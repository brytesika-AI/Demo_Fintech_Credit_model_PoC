// Deterministic credit core, running in the browser.
// Evaluates the exported LightGBM trees, computes exact TreeSHAP
// (Lundberg et al. 2020, Algorithm 2), and applies the same credit policy as
// pipeline/train.py. tests/parity.test.mjs checks it against Python.
// The LLM never touches anything in this file.

const sigmoid = (z) => 1 / (1 + Math.exp(-z));

// LightGBM numerical decision, including its missing-value semantics.
function goesLeft(node, x) {
  const [f, thr, defaultLeft, , , , missingType] = node;
  let v = x[f];
  const isNan = v === null || v === undefined || Number.isNaN(v);
  if (isNan && missingType !== 2) v = 0; // MissingType None/Zero: NaN -> 0
  if ((missingType === 1 && Math.abs(v) <= 1e-35) || (missingType === 2 && isNan)) {
    return defaultLeft === 1;
  }
  return v <= thr;
}

function treeValue(tree, x) {
  let n = tree.root;
  while (n >= 0) {
    const node = tree.nodes[n];
    n = goesLeft(node, x) ? node[3] : node[4];
  }
  return tree.leaves[-n - 1][0];
}

export function rawScore(model, x) {
  let s = 0;
  for (const t of model.trees) s += treeValue(t, x);
  return s;
}

export function predictPD(model, x) {
  return sigmoid(rawScore(model, x));
}

// ---------------------------------------------------------------- TreeSHAP
const cover = (tree, n) => (n >= 0 ? tree.nodes[n][5] : tree.leaves[-n - 1][1]);

function extend(m, pz, po, pi) {
  const l = m.length;
  m.push({ d: pi, z: pz, o: po, w: l === 0 ? 1 : 0 });
  for (let i = l - 1; i >= 0; i--) {
    m[i + 1].w += (po * m[i].w * (i + 1)) / (l + 1);
    m[i].w = (pz * m[i].w * (l - i)) / (l + 1);
  }
}

function unwind(m, i) {
  const l = m.length - 1;
  let n = m[l].w;
  const { o, z } = m[i];
  for (let j = l - 1; j >= 0; j--) {
    if (o !== 0) {
      const t = m[j].w;
      m[j].w = (n * (l + 1)) / ((j + 1) * o);
      n = t - (m[j].w * z * (l - j)) / (l + 1);
    } else {
      m[j].w = (m[j].w * (l + 1)) / (z * (l - j));
    }
  }
  for (let j = i; j < l; j++) {
    m[j].d = m[j + 1].d;
    m[j].z = m[j + 1].z;
    m[j].o = m[j + 1].o;
  }
  m.pop();
}

function unwoundSum(m, i) {
  const c = m.map((e) => ({ ...e }));
  unwind(c, i);
  return c.reduce((s, e) => s + e.w, 0);
}

function recurse(tree, x, phi, j, path, pz, po, pi) {
  const m = path.map((e) => ({ ...e }));
  extend(m, pz, po, pi);
  if (j < 0) {
    const v = tree.leaves[-j - 1][0];
    for (let i = 1; i < m.length; i++) {
      phi[m[i].d] += unwoundSum(m, i) * (m[i].o - m[i].z) * v;
    }
    return;
  }
  const node = tree.nodes[j];
  const f = node[0];
  const left = goesLeft(node, x);
  const hot = left ? node[3] : node[4];
  const cold = left ? node[4] : node[3];
  const rj = node[5];
  let iz = 1;
  let io = 1;
  let k = 1;
  while (k < m.length && m[k].d !== f) k++;
  if (k < m.length) {
    iz = m[k].z;
    io = m[k].o;
    unwind(m, k);
  }
  recurse(tree, x, phi, hot, m, (iz * cover(tree, hot)) / rj, io, f);
  recurse(tree, x, phi, cold, m, (iz * cover(tree, cold)) / rj, 0, f);
}

function expectedTree(tree, n = tree.root) {
  if (n < 0) return tree.leaves[-n - 1][0];
  const node = tree.nodes[n];
  return (
    (cover(tree, node[3]) * expectedTree(tree, node[3]) +
      cover(tree, node[4]) * expectedTree(tree, node[4])) /
    node[5]
  );
}

export function baseValue(model) {
  return model.trees.reduce((s, t) => s + expectedTree(t), 0);
}

/** Exact SHAP values in log-odds space; sum(phi) + baseValue == rawScore. */
export function treeShap(model, x) {
  const phi = new Array(model.feature_order.length).fill(0);
  for (const t of model.trees) {
    if (t.root < 0) continue; // a single-leaf tree only shifts the base value
    recurse(t, x, phi, t.root, [], 1, 1, -1);
  }
  return phi;
}

// ------------------------------------------------------------ credit policy
export function tierFor(policy, pd) {
  return policy.tiers.find((t) => pd < t.max_pd) ?? policy.tiers[policy.tiers.length - 1];
}

export function stressHaircut(policy, inflation) {
  return Math.min(
    policy.max_haircut,
    Math.max(0, inflation - policy.inflation_neutral) * policy.haircut_per_point,
  );
}

export function safeLimit(policy, pd, capacity, inflation, pricing, market) {
  const t = tierFor(policy, pd);
  const maxRepay = capacity * t.multiplier * policy.max_burden * (1 - stressHaircut(policy, inflation));
  const limit = Math.floor(maxRepay / Math.max(pricing, 1));
  const cap = market ? policy.max_limit?.[market] : null; // product maximum, e.g. ZAR 50,000
  return cap ? Math.min(limit, cap) : limit;
}

export function segmentFor(policy, pd, features) {
  const th = policy.segment_thresholds;
  if (pd >= th.decline_pd) return "Decline / High Risk";
  if ((features.macro_inflation ?? 0) >= th.macro_cpi) return "Macro-Stressed";
  if ((features.repeat_streak ?? 0) >= th.prime_streak && pd < th.prime_pd) return "Prime Repeat";
  return "Thin-File Growth";
}

export function expectedLoss(policy, pd, exposure) {
  return pd * policy.lgd * exposure;
}

/** Forward pass of an exported PyTorch MLP: median-impute → standardise → dense+ReLU … → sigmoid. */
export function predictMLP(m, features) {
  let h = m.feature_order.map((f, i) => {
    const v = features[f];
    const x = v == null || Number.isNaN(v) ? m.median[i] : v;
    return (x - m.mean[i]) / m.std[i];
  });
  m.layers.forEach((L, li) => {
    const out = L.W.map((row, j) => row.reduce((a, w, k) => a + w * h[k], L.b[j]));
    h = li < m.layers.length - 1 ? out.map((v) => (v > 0 ? v : 0)) : out;
  });
  return 1 / (1 + Math.exp(-h[0]));
}

/** Separate fraud model (PyTorch MLP): probability of first-payment default from identity / network signals.
 *  Scored apart from credit PD; it never changes the credit tier or the safe limit. */
export function predictFraud(data, features) {
  const fm = data.fraud?.model;
  if (!fm) return null;
  return fm.type === "mlp" ? predictMLP(fm, features) : predictPD(fm, fm.feature_order.map((f) => (features[f] ?? NaN)));
}

/** PyTorch credit challenger PD (monitoring only). */
export function predictChallenger(data, features) {
  const m = data.ml_stack?.torch_credit;
  return m ? predictMLP(m, features) : null;
}

export function fraudFlag(data, score) {
  return score != null && data.fraud ? score >= data.fraud.review_threshold : false;
}

/** Score one feature dict end to end. */
export function scoreBorrower(data, features, capacity, market) {
  const { model, policy } = data;
  const x = model.feature_order.map((f) => (features[f] ?? NaN));
  const raw = rawScore(model, x);
  const pd = sigmoid(raw);
  const tier = tierFor(policy, pd);
  const limit = safeLimit(policy, pd, capacity, features.macro_inflation ?? 0, features.pricing_ratio ?? 1, market);
  const shap = treeShap(model, x);
  const segment = segmentFor(policy, pd, features);
  const fraud = predictFraud(data, features);
  return { raw, pd, tier, segment, limit, shap, expectedLoss: expectedLoss(policy, pd, limit), fraud, fraudFlag: fraudFlag(data, fraud), challenger: predictChallenger(data, features) };
}
