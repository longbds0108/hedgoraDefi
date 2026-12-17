/** Questions shared by the landing page and the documentation, so both give the same answer. */
export const FAQ: { q: string; a: string; landing?: boolean }[] = [
  { q: 'Does Hedgora guarantee my loan will not be liquidated?', landing: true, a: 'No. Hedgora reduces debt from your reserve when your conditions are met, but prices can move faster than a repayment, an oracle or a keeper can fail, and your reserve can run out. Treat it as a way to reduce risk, not as insurance.' },
  { q: 'Who controls my funds?', landing: true, a: 'You do. Your reserve is recorded under your address. Funds you set aside can only repay your own protected loan or go back to you, and you can withdraw the free part at any time.' },
  { q: 'What happens if my reserve is not enough?', landing: true, a: 'The contract repays the smaller of what the target requires and what your limits allow. Your health factor improves but may not reach the target. If nothing is available, nothing is repaid and the app says so.' },
  { q: 'Do I have to sign each repayment?', landing: true, a: 'No. You sign once when you set the rules. After that anyone may send the repayment, but only when the trigger is reached and only within the limits you signed.' },
  { q: 'What if the keeper, the oracle or the network goes down?', landing: true, a: 'Anyone can send a repayment, so it does not depend on Hedgora’s own keeper, and a small optional fee pays whoever sends it. If nobody does, nothing is repaid. If the price is out of date, the contract refuses to act.' },
  { q: 'Which markets are supported?', a: 'On Arc Testnet, Hedgora’s own labelled test lending markets. The main ones take Circle’s testnet cirBTC as collateral; fallback markets take mcirBTC, a test token anyone can mint. Prices come from Hedgora test feeds that accept only prices signed by Pyth Pro. Adapters for Morpho Blue and Aave V4 are written and tested, including on forks of Arc Mainnet, but not deployed for protection: both protocols are on Arc Mainnet only. USDC and EURC debt can be protected, each from a reserve in the same currency.' },
  { q: 'Has Hedgora been audited?', landing: true, a: 'Not yet. The contracts are unaudited, and their source is verified on the Arc Testnet explorer so anyone can read it.' },
  { q: 'How do I stop protection?', a: 'Open Protect Loan and choose “Stop protection and return funds”. Nothing will repay the loan any more, and the funds left go back to your free reserve.' },
];

export function FaqList({ items }: { items: { q: string; a: string }[] }) {
  return (
    <div className="faq">
      {items.map(({ q, a }) => <details key={q} name="faq"><summary>{q}<span className="faq-mark" aria-hidden /></summary><p>{a}</p></details>)}
    </div>
  );
}
