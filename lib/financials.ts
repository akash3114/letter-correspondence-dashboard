/**
 * Canonical financial formulas.
 *
 * Amounts are exact bigint integers in the application's stored unit. Neither
 * formula clamps: a negative difference is real information (for example,
 * settled exceeding approved) and must survive to reporting.
 */
export function outstandingAmount(approved: bigint, settled: bigint): bigint {
  return approved - settled;
}

export function balanceClaimed(
  currentClaimed: bigint,
  settled: bigint,
): bigint {
  return currentClaimed - settled;
}
