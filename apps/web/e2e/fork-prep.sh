#!/bin/bash
# Fork prep for the UX check: gas for the test wallet, 15 EURC, 20 EURC of liquidity in mock-eurc, a fresh EUR price.
set -e
R=${FORK_RPC:-http://127.0.0.1:8547}; B=0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9; U=${1:-0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266}
E=0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a; M=0x37a1850c36A7ea6383B720c6Ad2FfcCF530169cB; F=0x0B9559b67F06F9e04F88423c6d67F3cA715DB4c4
cast rpc anvil_setBalance $U 0x56BC75E2D63100000 --rpc-url $R >/dev/null
for a in $B $F; do cast rpc anvil_impersonateAccount $a --rpc-url $R >/dev/null; cast rpc anvil_setBalance $a 0x56BC75E2D63100000 --rpc-url $R >/dev/null; done
cast send $E "approve(address,uint256)" $M 20000000 --from $B --unlocked --rpc-url $R >/dev/null
cast send $M "supply(uint256)" 20000000 --from $B --unlocked --rpc-url $R >/dev/null
cast send $E "transfer(address,uint256)" $U 15000000 --from $B --unlocked --rpc-url $R >/dev/null
cast send 0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5 "setPrice(int256)" 7400000000000 --from $F --unlocked --rpc-url $R >/dev/null
echo prepped
