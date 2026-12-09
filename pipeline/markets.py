"""
Market registry for JUMO's eight live African markets (verified Dec 2026).

Single source of truth for currency, channel/partner, regulators, starter limits and CPI.
- `cpi_history`: approximate annual-average CPI used to simulate 2021–2024 lending
  (the 2022–24 shock years). Replace with Zindi economic_indicators.csv when available.
- `cpi_now`: latest official print, with date and source (used for "today" scenarios).

Corrections vs the original brief (sourced):
- Benin (MOMOKASH/FAABA, live) replaces Cameroon, whose XpressLoan launch is planned for 2026.
- Côte d'Ivoire runs on MTN MoMo via MANSA Bank (VitKash), not Orange Money.
- Tanzania's Tigo / Tigo Pesa rebranded to Yas / Mixx by Yas (Nov 2024).
- Current CPI figures updated to the latest official releases.
"""

MARKETS = {
    "South Africa": dict(
        code="ZA", currency="ZAR", share=0.12, log_amt=7.4,
        channel="Partner Bank", partner="Nedbank Quick Loans (bank app)",
        regulator="National Credit Regulator (NCA) · SARB",
        privacy="POPIA s.71", rules="POPIA s.71 and the National Credit Act affordability rules",
        starter=500, max_limit=50000,
        cpi_now=5.2, cpi_now_date="Oct 2026", cpi_now_source="Stats SA",
        cpi_history={2021: 4.5, 2022: 6.9, 2023: 6.0, 2024: 4.4},
    ),
    "Kenya": dict(
        code="KE", currency="KES", share=0.18, log_amt=8.3,
        channel="Telco Mobile Wallet", partner="Airtel Money (KopaCash)",
        regulator="Central Bank of Kenya (DCP Regulations 2022)",
        privacy="Data Protection Act 2019 s.35", rules="Kenya Data Protection Act s.35 and CBK Digital Credit Providers Regulations",
        starter=3000, max_limit=None,
        cpi_now=7.3, cpi_now_date="Oct 2026", cpi_now_source="KNBS",
        cpi_history={2021: 6.1, 2022: 7.7, 2023: 7.7, 2024: 4.5},
    ),
    "Ghana": dict(
        code="GH", currency="GHS", share=0.15, log_amt=5.6,
        channel="Telco Mobile Wallet", partner="MTN MoMo",
        regulator="Bank of Ghana",
        privacy="Data Protection Act 2012 (Act 843)", rules="Ghana Data Protection Act 2012 (Act 843) and Bank of Ghana consumer-protection directives",
        starter=150, max_limit=None,
        cpi_now=5.5, cpi_now_date="Oct 2026", cpi_now_source="Ghana Statistical Service",
        cpi_history={2021: 10.0, 2022: 31.9, 2023: 38.1, 2024: 22.0},
    ),
    "Uganda": dict(
        code="UG", currency="UGX", share=0.14, log_amt=11.4,
        channel="Telco Mobile Wallet", partner="MTN MoMo & Airtel Money",
        regulator="Bank of Uganda",
        privacy="Data Protection and Privacy Act 2019", rules="Uganda Data Protection and Privacy Act 2019 and Bank of Uganda consumer-protection guidelines",
        starter=50000, max_limit=None,
        cpi_now=7.2, cpi_now_date="Nov 2026", cpi_now_source="UBOS",
        cpi_history={2021: 2.2, 2022: 7.2, 2023: 5.4, 2024: 3.3},
    ),
    "Tanzania": dict(
        code="TZ", currency="TZS", share=0.12, log_amt=11.0,
        channel="Telco Mobile Wallet", partner="Mixx by Yas (formerly Tigo Pesa)",
        regulator="Bank of Tanzania",
        privacy="Personal Data Protection Act 2022", rules="Tanzania Personal Data Protection Act 2022 and Bank of Tanzania consumer-protection rules",
        starter=30000, max_limit=None,
        cpi_now=4.2, cpi_now_date="Jul 2026", cpi_now_source="NBS Tanzania",
        cpi_history={2021: 3.7, 2022: 4.4, 2023: 3.8, 2024: 3.1},
    ),
    "Zambia": dict(
        code="ZM", currency="ZMW", share=0.11, log_amt=6.4,
        channel="Telco Mobile Wallet", partner="MTN MoMo (incl. Kwanisa Na MoMo)",
        regulator="Bank of Zambia",
        privacy="Data Protection Act 2021", rules="Zambia Data Protection Act 2021 and Bank of Zambia consumer-protection guidelines",
        starter=250, max_limit=None,
        cpi_now=6.4, cpi_now_date="Nov 2026", cpi_now_source="ZamStats",
        cpi_history={2021: 22.0, 2022: 11.0, 2023: 10.9, 2024: 15.0},
    ),
    "Côte d'Ivoire": dict(
        code="CI", currency="XOF", share=0.10, log_amt=10.0,
        channel="Telco Mobile Wallet", partner="MTN MoMo with MANSA Bank (VitKash)",
        regulator="BCEAO (UMOA)",
        privacy="Law 2013-450 on personal data", rules="Côte d'Ivoire Law 2013-450 on personal data and BCEAO consumer-protection rules",
        starter=10000, max_limit=None,
        cpi_now=1.6, cpi_now_date="2026 avg (BCEAO forecast, UEMOA)", cpi_now_source="BCEAO",
        cpi_history={2021: 4.2, 2022: 5.2, 2023: 4.4, 2024: 3.5},
    ),
    "Benin": dict(
        code="BJ", currency="XOF", share=0.08, log_amt=9.8,
        channel="Telco Mobile Wallet", partner="MTN MoMo (MOMOKASH) & FAABA",
        regulator="BCEAO (UMOA)",
        privacy="Code du numérique 2018", rules="Benin Code du numérique (2018) and BCEAO consumer-protection rules",
        starter=10000, max_limit=None,
        cpi_now=1.6, cpi_now_date="2026 avg (BCEAO forecast, UEMOA)", cpi_now_source="BCEAO",
        cpi_history={2021: 1.7, 2022: 1.4, 2023: 2.8, 2024: 1.2},
    ),
}

PIPELINE_MARKETS = [{"market": "Cameroon", "currency": "XAF", "partner": "XpressLoan", "status": "Launch planned 2026"}]
