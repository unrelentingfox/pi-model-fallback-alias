# Changelog

## [0.3.0](https://github.com/unrelentingfox/pi-model-fallback-alias/compare/v0.2.1...v0.3.0) (2026-12-31)


### Features

* add session-local cooldown scope ([#42](https://github.com/unrelentingfox/pi-model-fallback-alias/issues/42)) ([305bfb6](https://github.com/unrelentingfox/pi-model-fallback-alias/commit/305bfb6f961997bffedb1cfd9e8920b4af067271))
* retry committed failures up to a limit ([#41](https://github.com/unrelentingfox/pi-model-fallback-alias/issues/41)) ([3658997](https://github.com/unrelentingfox/pi-model-fallback-alias/commit/3658997cb1faecd768dd7cb73c6440c02e9ab5fc))
* stream thinking before fallback commits ([#36](https://github.com/unrelentingfox/pi-model-fallback-alias/issues/36)) ([3cba525](https://github.com/unrelentingfox/pi-model-fallback-alias/commit/3cba525d989f8d85a61e9c7b56513a0a7ce3bd42))
* support prompt cache warming for aliases ([#46](https://github.com/unrelentingfox/pi-model-fallback-alias/issues/46)) ([9e75e45](https://github.com/unrelentingfox/pi-model-fallback-alias/commit/9e75e45a815696320c54469a3c9dea9eaabb0c31))


### Bug Fixes

* drop replayed thinking from target requests ([#43](https://github.com/unrelentingfox/pi-model-fallback-alias/issues/43)) ([0830aac](https://github.com/unrelentingfox/pi-model-fallback-alias/commit/0830aac90436a11d1a78b64a8e42b7a7219479df))
* replay signed thinking for the same target ([#45](https://github.com/unrelentingfox/pi-model-fallback-alias/issues/45)) ([0f250a9](https://github.com/unrelentingfox/pi-model-fallback-alias/commit/0f250a9b19bdeeabd0c9936e2ae0bbde746c022b))

## [0.2.1](https://github.com/unrelentingfox/pi-model-fallback-alias/compare/v0.2.0...v0.2.1) (2026-10-13)


### Bug Fixes

* share bound session state across extension copies in one process ([#30](https://github.com/unrelentingfox/pi-model-fallback-alias/issues/30)) ([f7e12b8](https://github.com/unrelentingfox/pi-model-fallback-alias/commit/f7e12b8c2f3631227d3664d34249cf70a9d559d2))

## [0.2.0](https://github.com/unrelentingfox/pi-model-fallback-alias/compare/v0.1.1...v0.2.0) (2026-09-15)


### Features

* allow loops in fallback aliases ([#21](https://github.com/unrelentingfox/pi-model-fallback-alias/issues/21)) ([f84a435](https://github.com/unrelentingfox/pi-model-fallback-alias/commit/f84a43536394341b37ae1cdf5f9dd12313c3751e))


### Bug Fixes

* clear non-alias model status ([#19](https://github.com/unrelentingfox/pi-model-fallback-alias/issues/19)) ([01780f9](https://github.com/unrelentingfox/pi-model-fallback-alias/commit/01780f911e27c3ecdb185c8fa39eb831b6ac5680))
* retry missing npm releases ([bfde318](https://github.com/unrelentingfox/pi-model-fallback-alias/commit/bfde318a31f8e426ad08d31f1a94497dd62f9c0a))

## [0.1.1](https://github.com/unrelentingfox/pi-model-fallback-alias/compare/v0.1.0...v0.1.1) (2026-09-09)


### Bug Fixes

* refresh selected model status ([81b9efc](https://github.com/unrelentingfox/pi-model-fallback-alias/commit/81b9efcf4011715935fc262431ab9f56df53e046))

## 0.1.0

Initial public release.

- Register stable `alias/*` models backed by configurable target chains.
- Fail over before output commits and share target cooldowns across processes.
- Support nested aliases, latency timeouts, status output, and latency reports.
- Store runtime state outside the installed package directory.
