# Developer Documentation Index (हिंदी)

यह folder project maintainers और नए developers के लिए internal documentation रखता है। इनमें से कोई file customer/Admin application screen में render नहीं होती।

- [संपूर्ण Developer Guide](DEVELOPER_GUIDE_HI.md) — repository architecture, file-by-file map, frontend/backend/Android, tests, configuration, security invariants और safe development workflow।
- [Backend API Route Reference](API_ROUTE_REFERENCE_HI.md) — सभी API paths और access rules।
- [Configuration Reference](CONFIGURATION_REFERENCE_HI.md) — JSON, Firebase rules, PWA manifest और package configuration की key-by-key व्याख्या। — Express API endpoints, method, purpose, access boundary और route-change checklist।
- [Security Hardening Plan](SECURITY-HARDENING-PLAN.md) — security improvements की योजना; actual deployed status source/CI से verify करें।
- [Design Reference Specification](../DESIGN-REFERENCE-SPEC.md) — visual design requirements और reference guidance।

**नियम:** code बदलने पर संबंधित documentation और regression tests उसी pull request में update करें। Documentation implementation का विकल्प नहीं है; exact behavior के लिए source और tests देखें।
