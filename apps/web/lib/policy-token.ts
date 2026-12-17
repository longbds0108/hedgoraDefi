/**
 * Most policy events carry only the policy id. The token a policy repays in is in its PolicyCreated event, and in the
 * policies read from the contract when the history does not go back that far. `args.token` is filled in from those, so
 * an amount can name its currency and the USDC / EURC filter finds every event of a policy.
 */
type Item = { kind: string; args: Record<string, unknown> };

export function withPolicyTokens<T extends Item>(items: T[], policies: readonly { id: bigint; token: string }[] = []): T[] {
  const token = new Map<string, unknown>(policies.map((p) => [String(p.id), p.token]));
  for (const i of items) if (i.kind === 'PolicyCreated' && i.args.token) token.set(String(i.args.id), i.args.token);
  return items.map((i) => {
    const t = i.args.id !== undefined && !i.args.token ? token.get(String(i.args.id)) : undefined;
    return t ? { ...i, args: { ...i.args, token: t } } : i;
  });
}
