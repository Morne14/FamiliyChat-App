// Month-end forecast (pure, no React): what's already spent + bills still due + the spending still expected before the month ends.
// "Expected" comes from a typical month: the MEDIAN of up to 3 earlier months, minus the fixed bills (those are added separately
// as spent / still due), scaled by how much of the month is left. So it shrinks to the real total as the month runs out, and one
// lumpy month (an import, a one-off purchase) can't drag it up the way an average did.
const median = (xs) => {
  const a = [...xs].sort((x, y) => x - y);
  const n = a.length;
  return n === 0 ? 0 : n % 2 ? a[(n - 1) / 2] : Math.round((a[n / 2 - 1] + a[n / 2]) / 2);
};

export function forecastMonthEnd({ spent, unpaidCents, billsTotalCents, paidBillsCents, earlierExpenses, day, daysInMonth, daysLeft }) {
  const committed = spent + unpaidCents;
  if (earlierExpenses.length) {
    const typicalVariable = median(earlierExpenses.map((e) => Math.max(e - billsTotalCents, 0)));
    const restVariable = Math.round(typicalVariable * (Math.max(daysLeft - 1, 0) / daysInMonth));
    return committed + restVariable;
  }
  // no history yet: this month's own pace for the part that isn't a bill
  const variableSoFar = Math.max(spent - paidBillsCents, 0);
  return Math.round(committed + (variableSoFar / Math.max(day, 1)) * Math.max(daysLeft - 1, 0));
}
