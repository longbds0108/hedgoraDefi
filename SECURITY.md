# Security policy

## Status

Hedgora has not had an independent audit. The owner is one key on each network today; a multisig handover is planned (see [docs/ADMIN_AND_TRUST.md](docs/ADMIN_AND_TRUST.md)). Arc Mainnet contracts are deployed for integration testing only; the app is read-only there.

## Reporting a vulnerability

Please do not open a public issue or pull request for a vulnerability.

- Report privately to the project owner. Contact: **[owner to fill in: a private channel, not stored in this repository]**.
- Include: the contract or file, the network and address, the steps to reproduce, and the impact you expect.
- Do not test against funds that are not yours, and do not run denial-of-service tests against the public RPC or the keeper.
- Expect an acknowledgement within a few days. Fixes ship as a new contract version; the admin changes that matter (adapters, oracle age, keepers, feed release) take 24 hours on chain, so a fix may be announced before it is live.

## Official contacts

There is no official contact yet with Circle, Chronicle or Pyth. No name, email or chat handle for them is listed here, and no address in this repository should be read as one. The security contact above is a placeholder for the owner to fill in.

## Scope

In scope: `contracts/src` (ProtectionManager, ReserveVault, RepayExecutor, the adapters, PythProFeedRelay), the keeper in `keeper/`, the web app in `apps/web`, and the scripts that move ownership or change roles.

Out of scope: the testnet faucet, third-party oracles (Chronicle, Pyth Pro, Circle's USDC contract), and issues that need control of the owner key.

## Known limits

The threat model lists the known risks and their status: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md). The incident steps are in [docs/INCIDENT_RUNBOOK.md](docs/INCIDENT_RUNBOOK.md).
