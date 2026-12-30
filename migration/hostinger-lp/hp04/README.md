# HP-04 Brown migration navigation — verification only

Target: the migration Hostinger site's /lp/design-theme-boot.js, not the renewal-demo/ files, OMS, or current live store. This folder deliberately does not replace the normal demo's root design-theme-boot.js.

Original publicly served JavaScript SHA-256: 4bdab8fcaf8da51cefca562d5773f24a8c20cab7bb9207a5ed32a6f8a4e79c94 (4843 bytes).
Candidate SHA-256: 54aa6032bc91c96e1c0727e18798457474d8d36c688fb380434117f1b0002621 (8292 bytes).
The original bytes are preserved exactly as a prefix; the append-only code marks approved Brown product, cart and LP paths and uses relative same-site paths, including after a domain migration. Forms, external links, explicit opt-outs and other paths are protected. No secrets or customer data.

Local isolated browser verification: 4 captured pages (top, guide, product, empty cart), 2 viewport widths, 2 simulated hosts, 16 page loads; existing native purchase form preserved; external network and order submission blocked. This does not certify the live verification store, full assets, or real purchases.

Deploy this single file only after confirming matching current live verification source hash, separately backing up that file and confirming the deployment target and method. Never deploy this folder wholesale or merge into main. Re-check first-visit navigation on the actual verification store; roll back this exact file if the check fails. Do not send orders, change DNS, or touch OMS/current main store.
