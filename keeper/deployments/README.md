# Deployment manifest for the keeper

The keeper reads its ProtectionManager address from `arc-testnet-v5.json` in this folder (env `DEPLOYMENT_MANIFEST` can point elsewhere). It refuses any manifest that is not version 5.

This file is a copy of `contracts/deployments/arc-testnet-v5.json`, made after the v5 deployment:

    node scripts/sync-deployment.mjs

Until then the keeper refuses to start (it has no v5 deployment to run against). The keeper never runs against v1 or v4.
