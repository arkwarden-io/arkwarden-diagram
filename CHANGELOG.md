# Changelog

All notable changes to ArkWarden Diagram are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.8](https://github.com/arkwarden-io/arkwarden-diagram/compare/v0.2.7...v0.2.8) (2026-12-31)


### Bug Fixes

* **engine:** prevent overlapping labels and show the dot grid in diagram pictures ([#83](https://github.com/arkwarden-io/arkwarden-diagram/issues/83)) ([7747a16](https://github.com/arkwarden-io/arkwarden-diagram/commit/7747a1616de41abac9e9b424d3c9c5dea521b0015bb5ad8f6a57b4f4043117f5))


### Documentation

* remove picture input from the README introduction ([#80](https://github.com/arkwarden-io/arkwarden-diagram/issues/80)) ([fdf8c80](https://github.com/arkwarden-io/arkwarden-diagram/commit/fdf8c80b9e8475a19bbf6cdfdf7495b083f7b75ee7c670a34e1d693c41cd6329))


### Build & Dependencies

* **deps-dev:** upgrade glob to 15.0.20 and js-yaml to 4.3.3 ([#82](https://github.com/arkwarden-io/arkwarden-diagram/issues/82)) ([a4b1b7d](https://github.com/arkwarden-io/arkwarden-diagram/commit/a4b1b7dc20561f73d4edb8217ecfa9467b82715b9ddecb756cac99f5716a5c5d))

## [0.2.7](https://github.com/arkwarden-io/arkwarden-diagram/compare/v0.2.6...v0.2.7) (2026-12-30)


### Bug Fixes

* cover access levels in receipts and fail the check on override files ([#78](https://github.com/arkwarden-io/arkwarden-diagram/issues/78)) ([3ba5d0a](https://github.com/arkwarden-io/arkwarden-diagram/commit/3ba5d0aa5b70938c7551a2f77b1cdbd65a165464b2d364fc9461c4c7a1d1fc9f))
* **engine:** stop on flowchart lines that cannot be read instead of dropping them ([#76](https://github.com/arkwarden-io/arkwarden-diagram/issues/76)) ([1a52995](https://github.com/arkwarden-io/arkwarden-diagram/commit/1a52995925c8ce43ada7fea6e4e40e22ba507fcab067d98b29e5ae1a0e9b4cfb))


### Build & Dependencies

* **deps-dev:** bump the npm-minor-patch group with 4 updates ([#68](https://github.com/arkwarden-io/arkwarden-diagram/issues/68)) ([a9d0980](https://github.com/arkwarden-io/arkwarden-diagram/commit/a9d098011c546573d14e89e2070ff3349105c6c87c805d35f9a0977fade7bc4e))
* **deps-dev:** move minimatch to 11.0.31, past its security advisory ([#79](https://github.com/arkwarden-io/arkwarden-diagram/issues/79)) ([0f1d4ef](https://github.com/arkwarden-io/arkwarden-diagram/commit/0f1d4ef07622cc0ee93b4d642b3a55ad0b4b165e5a0224adb18ff474f9c3fd44))

## [0.2.6](https://github.com/arkwarden-io/arkwarden-diagram/compare/v0.2.5...v0.2.6) (2026-12-28)


### Features

* **engine:** draw the light theme in white and grey and the focus ring in the text colour ([#74](https://github.com/arkwarden-io/arkwarden-diagram/issues/74)) ([f6c2ba9](https://github.com/arkwarden-io/arkwarden-diagram/commit/f6c2ba946440bd6eb77d5a8242846be3c537ef54ee5938d6a20cf1f0ca963957))


### Documentation

* show the black and white logo in the README and make the Marketplace badge black ([#72](https://github.com/arkwarden-io/arkwarden-diagram/issues/72)) ([79bf4a2](https://github.com/arkwarden-io/arkwarden-diagram/commit/79bf4a2453bd7f51fc782dc02c4b0088c308568165650109d961d361c475712a))

## [0.2.5](https://github.com/arkwarden-io/arkwarden-diagram/compare/v0.2.4...v0.2.5) (2026-12-28)


### Bug Fixes

* **action:** ask for the audience of the control plane's origin by default ([#60](https://github.com/arkwarden-io/arkwarden-diagram/issues/60)) ([fd27fcb](https://github.com/arkwarden-io/arkwarden-diagram/commit/fd27fcb25bc182f2de63ea42988ae1770b6f0530e45713e4bf9a9e1b801e4362))
* **action:** keep one comment of its own per model, and pass check when your code replaced a placeholder ([#61](https://github.com/arkwarden-io/arkwarden-diagram/issues/61)) ([34eb1ef](https://github.com/arkwarden-io/arkwarden-diagram/commit/34eb1efa19f0219f7775908cd03d6fef93116a94145fa758f065b4174a4ca490))
* **engine:** keep the text of faded graph cards readable ([#59](https://github.com/arkwarden-io/arkwarden-diagram/issues/59)) ([7282ff5](https://github.com/arkwarden-io/arkwarden-diagram/commit/7282ff5f01c47db1c32870e89dce5a9037da40fe9114fef3cfe83ae38df9237a))
* **engine:** name the settings a model does not keep, and mark what was read from another cloud for review ([#70](https://github.com/arkwarden-io/arkwarden-diagram/issues/70)) ([90d6a4d](https://github.com/arkwarden-io/arkwarden-diagram/commit/90d6a4d59f78be166e5f8ffabe20c45b82a761ca1a840f889a18b4fe2949b44b))
* say which resources are not drawn and remove duplicate pull request comments ([#63](https://github.com/arkwarden-io/arkwarden-diagram/issues/63)) ([3b2316a](https://github.com/arkwarden-io/arkwarden-diagram/commit/3b2316a6f89e9f3f46fb71d4f51e90cbcc325430be67fdde8b4369678396e233))


### Performance

* **engine:** read very large Terraform files in time that grows with the file, not its square ([#67](https://github.com/arkwarden-io/arkwarden-diagram/issues/67)) ([ecbc02c](https://github.com/arkwarden-io/arkwarden-diagram/commit/ecbc02cda48ea8022884cfdbc861560076344c6caada4f1ddb10a0bd3a5fcd82))


### Documentation

* link the README to the Diagram guide and product page ([#66](https://github.com/arkwarden-io/arkwarden-diagram/issues/66)) ([649030e](https://github.com/arkwarden-io/arkwarden-diagram/commit/649030e4f6cd8e6fc82f036d0e711248d9fa4455c04bc96e07180df4ef4175e3))
* say how Diagram and Blastmap differ ([#62](https://github.com/arkwarden-io/arkwarden-diagram/issues/62)) ([e5a5549](https://github.com/arkwarden-io/arkwarden-diagram/commit/e5a5549bbcb30325a963c5d008a42b1820c30b02cc2aebe4080e81a0224f2607))


### Build & Dependencies

* **deps-dev:** bump the npm-minor-patch group with 6 updates ([#51](https://github.com/arkwarden-io/arkwarden-diagram/issues/51)) ([c9d549e](https://github.com/arkwarden-io/arkwarden-diagram/commit/c9d549ead9f582f5af55230a9db254af5df14a33007a7401c825813674bded43))
* **deps:** validate with OpenTofu 1.13.13 and update semver to 7.8.6 ([#64](https://github.com/arkwarden-io/arkwarden-diagram/issues/64)) ([26932a6](https://github.com/arkwarden-io/arkwarden-diagram/commit/26932a6b925a9b3e49bea53f27738168bd180ad9bc7aaefd753f39028f67a730))

## [0.2.4](https://github.com/arkwarden-io/arkwarden-diagram/compare/v0.2.3...v0.2.4) (2026-12-22)


### Bug Fixes

* **action:** pass, and say so, when an upload is not an approval because several approvers are required ([#54](https://github.com/arkwarden-io/arkwarden-diagram/issues/54)) ([719c2da](https://github.com/arkwarden-io/arkwarden-diagram/commit/719c2da84ddc557e020b54338b0a220b84ae4c7644096e886c463ee22d4d6051))
* **action:** pass, and say why, when the plan keeps no approvals or has no room for another diagram ([#55](https://github.com/arkwarden-io/arkwarden-diagram/issues/55)) ([7d95926](https://github.com/arkwarden-io/arkwarden-diagram/commit/7d95926dba0bf59735fb293f74b14439641b859ab6c8e9ac9575b6a790f566b9))
* **cli:** label a generated diagram with the chosen cloud's services ([#50](https://github.com/arkwarden-io/arkwarden-diagram/issues/50)) ([683f93b](https://github.com/arkwarden-io/arkwarden-diagram/commit/683f93b42a33fe1ae29e9c8da2ba198b9b9d2466b12bc151fdd9a58904b59400))
* **engine:** name Azure components as Microsoft does, create GKE clusters without a default pool, and label the SVG ([#56](https://github.com/arkwarden-io/arkwarden-diagram/issues/56)) ([526d2b0](https://github.com/arkwarden-io/arkwarden-diagram/commit/526d2b0e31fac2a0dc2d3591b4362f34bd0c5ff3b23c8fc371690dede77a3ca3))
* **engine:** name kinds and their fields in the target cloud's words ([#49](https://github.com/arkwarden-io/arkwarden-diagram/issues/49)) ([e9da3de](https://github.com/arkwarden-io/arkwarden-diagram/commit/e9da3dea5f74cb601d85400f5982406e2c9ad906523d5f2688e89c927d103699))


### Documentation

* **env:** use Claude Sonnet 5.5 as the example Bedrock model ([#47](https://github.com/arkwarden-io/arkwarden-diagram/issues/47)) ([abc4118](https://github.com/arkwarden-io/arkwarden-diagram/commit/abc411896c23dabd5d69ccbeb0a3e38ed38837585bb0ffa8c9759c323148fde8))

## [0.2.3](https://github.com/arkwarden-io/arkwarden-diagram/compare/v0.2.2...v0.2.3) (2026-12-15)


### Documentation

* show the current release in the install-cli example and keep the README's versions current ([#45](https://github.com/arkwarden-io/arkwarden-diagram/issues/45)) ([14a66fd](https://github.com/arkwarden-io/arkwarden-diagram/commit/14a66fdf3b3472917eb14d6b445f0027fb06e8f82e930207acddc7f88e01e8a2))

## [0.2.2](https://github.com/arkwarden-io/arkwarden-diagram/compare/v0.2.1...v0.2.2) (2026-12-15)


### Bug Fixes

* **release:** tag releases vX.Y.Z, as the other ArkWarden repositories do ([#43](https://github.com/arkwarden-io/arkwarden-diagram/issues/43)) ([42ec554](https://github.com/arkwarden-io/arkwarden-diagram/commit/42ec554345d877741963bd93e3a72471c9fb0d88cc1122420d782b2e32511651))

## [0.2.1](https://github.com/arkwarden-io/arkwarden-diagram/compare/cli-v0.2.0...cli-v0.2.1) (2026-12-15)


### Features

* **action:** serve the Action from the repository root so the GitHub Marketplace can list it ([#42](https://github.com/arkwarden-io/arkwarden-diagram/issues/42)) ([ac2b882](https://github.com/arkwarden-io/arkwarden-diagram/commit/ac2b8823b21d89bd31ec1b85eff9771476a75691de5e64fcd4f603aa897de82f))


### Bug Fixes

* **engine:** keep node ids independent of grants that are not drawn ([#39](https://github.com/arkwarden-io/arkwarden-diagram/issues/39)) ([4c01120](https://github.com/arkwarden-io/arkwarden-diagram/commit/4c0112049afe224b1fd5255ea27ab139ff6b6bc88be567b48ccfce4afdbb51f1))


### Build & Dependencies

* **deps-dev:** bump the npm-minor-patch group with 3 updates ([#37](https://github.com/arkwarden-io/arkwarden-diagram/issues/37)) ([7123fc0](https://github.com/arkwarden-io/arkwarden-diagram/commit/7123fc01d0d6cac903c60a8766026bd1e95ba41516f62c01e6f33233ee6faa7f))

## [0.2.0](https://github.com/arkwarden-io/arkwarden-diagram/compare/cli-v0.1.0...cli-v0.2.0) (2026-12-12)


### ⚠ BREAKING CHANGES

* **engine:** name every component by its Terraform name, hand out same-kind ids in linear time and draw a file whose only components are flagged ([#28](https://github.com/arkwarden-io/arkwarden-diagram/issues/28))

### Features

* **brand:** write the product name as ArkWarden in all text ([#8](https://github.com/arkwarden-io/arkwarden-diagram/issues/8)) ([bce00ee](https://github.com/arkwarden-io/arkwarden-diagram/commit/bce00ee121ac0b2628bba75fb9a04e1ce2b935df8b862516ae3493103b830c94))
* **diagram:** add a light theme beside the dark one ([#25](https://github.com/arkwarden-io/arkwarden-diagram/issues/25)) ([3e7a354](https://github.com/arkwarden-io/arkwarden-diagram/commit/3e7a354d1fbc46ac919a8495a3b27cb60be8d465dbd449c3f114b6399804af6a))
* **diagram:** draw every picture in one dark theme with icon-tile cards, dashed boxes and round-ended lines ([#24](https://github.com/arkwarden-io/arkwarden-diagram/issues/24)) ([e5ae3ed](https://github.com/arkwarden-io/arkwarden-diagram/commit/e5ae3edc27312fd674cc189360c011dc59efe0985efc2cc059016ee71276e7d1))
* **graph:** draw who can reach what in the Security view ([#19](https://github.com/arkwarden-io/arkwarden-diagram/issues/19)) ([13cf162](https://github.com/arkwarden-io/arkwarden-diagram/commit/13cf16261e24fa015d7a877524e3ae3784263b3a8452bfe01ffc43e10956bcb3))
* **models:** sync the managed-model contract copy and list Claude Fable 5.2 as unserved ([#13](https://github.com/arkwarden-io/arkwarden-diagram/issues/13)) ([131ca8b](https://github.com/arkwarden-io/arkwarden-diagram/commit/131ca8bb55c0d3a1a6922894edb9f9859083a3df28774d1a346d23c6454a8be4))


### Bug Fixes

* **action:** leave generated function source alone, keep a comment per model and sign the whole evidence receipt ([#26](https://github.com/arkwarden-io/arkwarden-diagram/issues/26)) ([35a4333](https://github.com/arkwarden-io/arkwarden-diagram/commit/35a43332d0ea5d1e440f07909c6df393c6a57c66d61c5bb17d3ace356b19315a))
* **deps:** move cross-spawn, brace-expansion, glob and minimatch to their patched releases ([#10](https://github.com/arkwarden-io/arkwarden-diagram/issues/10)) ([0561250](https://github.com/arkwarden-io/arkwarden-diagram/commit/0561250c1d803a10ed37cf9187a8a200190cddee91680b7f775ea15209c2f6bc))
* **deps:** override c8's glob and minimatch to patched releases so npm audit is clean ([#11](https://github.com/arkwarden-io/arkwarden-diagram/issues/11)) ([dfe8214](https://github.com/arkwarden-io/arkwarden-diagram/commit/dfe82148fa46622933d22b772905257cd920f3c2338ca8ce7fffc52d9318765e))
* **engine:** draw a resource of a type no component is built from as a flagged node ([#29](https://github.com/arkwarden-io/arkwarden-diagram/issues/29)) ([ebf1aee](https://github.com/arkwarden-io/arkwarden-diagram/commit/ebf1aeeb8634d199ac9d7814eed5ae05d4c010d0e88b07596e91cf92aaccae62))
* **engine:** name every component by its Terraform name, hand out same-kind ids in linear time and draw a file whose only components are flagged ([#28](https://github.com/arkwarden-io/arkwarden-diagram/issues/28)) ([7d74ff0](https://github.com/arkwarden-io/arkwarden-diagram/commit/7d74ff09d6ffee90db06aa798f47e8f4a4d17d42110217d59a4e9ee68dc450da))
* **engine:** read Mermaid flowchart lines in linear time so a long run of spaces cannot hang the importer ([#12](https://github.com/arkwarden-io/arkwarden-diagram/issues/12)) ([6e08028](https://github.com/arkwarden-io/arkwarden-diagram/commit/6e08028d5f8d92f0eba24713a6635c622611cead047dfcd350e0525be1cf6dfa))
* **engine:** read nested template quotes, draw only wiring that was read and keep graph identity stable ([#27](https://github.com/arkwarden-io/arkwarden-diagram/issues/27)) ([a3c00db](https://github.com/arkwarden-io/arkwarden-diagram/commit/a3c00db0eb3e89e739a12cef522d14e448c91a0fd9208227a8dc5c1c36b968a7))
* **explain:** stop stating a default region and public ingress the model doesn't hold ([#7](https://github.com/arkwarden-io/arkwarden-diagram/issues/7)) ([4e7d735](https://github.com/arkwarden-io/arkwarden-diagram/commit/4e7d735c565a81b7a0e7331f385f3b36b88e1003cf8dc3d2f48f20ec032b6f2d))


### Documentation

* add a trade marks section to the README ([#17](https://github.com/arkwarden-io/arkwarden-diagram/issues/17)) ([c362b0f](https://github.com/arkwarden-io/arkwarden-diagram/commit/c362b0f027aff826175b82f4909ad69ca6b5bab617b59ea789353f14ce8ec7c1))
* drop the empty Unreleased section from the changelog ([#35](https://github.com/arkwarden-io/arkwarden-diagram/issues/35)) ([fb04f07](https://github.com/arkwarden-io/arkwarden-diagram/commit/fb04f073a3f172a290f8a21e795a87e32132ea8bdce9c88455b1b10d638e89da))
* **env:** describe the managed-model proxy as UK-hosted (London) ([#33](https://github.com/arkwarden-io/arkwarden-diagram/issues/33)) ([fdb2b62](https://github.com/arkwarden-io/arkwarden-diagram/commit/fdb2b622c2a110de47342487dcfce6bb63080061945ed421fa6a9cb4e8cbe8e4))
* **security:** acknowledge reports within 3 working days ([#14](https://github.com/arkwarden-io/arkwarden-diagram/issues/14)) ([f73999e](https://github.com/arkwarden-io/arkwarden-diagram/commit/f73999e52cc8c42099921d3fc6da5b129739482e83827bef45b2aa0222ac5bf5))
* **security:** add the emergency-release flow and the severity-keyed fix targets ([#31](https://github.com/arkwarden-io/arkwarden-diagram/issues/31)) ([dc42687](https://github.com/arkwarden-io/arkwarden-diagram/commit/dc4268725a6b0987a035ba67b671885b91baea48732546fa73871637ef11f31e))


### Build & Dependencies

* **deps-dev:** bump oxlint from 1.94.0 to 1.95.0 in the npm-minor-patch group ([#21](https://github.com/arkwarden-io/arkwarden-diagram/issues/21)) ([ee9fb78](https://github.com/arkwarden-io/arkwarden-diagram/commit/ee9fb78f3c63a6bbb31a7ea87d4c633546b5c62fbb8115a8339467cee50b934f))
* **deps-dev:** bump the npm-minor-patch group across 1 directory with 4 updates ([#2](https://github.com/arkwarden-io/arkwarden-diagram/issues/2)) ([b7a260b](https://github.com/arkwarden-io/arkwarden-diagram/commit/b7a260b88b0d34d01ccb9527e8ba89bcbfc88a4ec30351ff421fbd36b4f83eb1))
* **deps-dev:** bump the npm-minor-patch group with 2 updates ([#16](https://github.com/arkwarden-io/arkwarden-diagram/issues/16)) ([b6f73fd](https://github.com/arkwarden-io/arkwarden-diagram/commit/b6f73fd76a4f0e9f727ea7d0e5de288f9daeb0a7d704fa08a53f7ca74e56cabe))
* **deps:** bump Trivy to 0.76.2 and Semgrep to 1.186.0 in the security scan ([#9](https://github.com/arkwarden-io/arkwarden-diagram/issues/9)) ([3b7f722](https://github.com/arkwarden-io/arkwarden-diagram/commit/3b7f722036d289f2e544a42b0f4a65f0dfce3998e8cec6485f113d1badcbf63d))
* **deps:** resolve only npm versions published at least a day ago ([#30](https://github.com/arkwarden-io/arkwarden-diagram/issues/30)) ([eed2ef2](https://github.com/arkwarden-io/arkwarden-diagram/commit/eed2ef2ed273c29d950706e23d0874f8657d5e12051e5dbf1146bebb3a31eff1))

## [0.1.0] - 2026-12-04

First release of the ArkWarden Diagram CLI: plain English, diagrams and Terraform through one model, with a review gate and signed receipts.

[0.1.0]: https://github.com/arkwarden-io/arkwarden-diagram/releases/tag/cli-v0.1.0
