/** For tests of code that must take time in step with the length of what it is given (not a limit in ms: a busy machine goes over it). */

/** Processor time of one call, in ms: what else the machine is doing does not count. */
const cost = (run: () => unknown): number => {
  const from = process.cpuUsage();
  run();
  const used = process.cpuUsage(from);
  return (used.user + used.system) / 1000;
};
/**
 * How the time grows when the text gets four times as long: in step with it that is four times, with its square sixteen.
 * The least of three each, and 40 ms over: something that small holds nobody up.
 */
export const growsInStep = (run: (n: number) => unknown, n: number): { ok: boolean; said: string } => {
  const least = (size: number) => Math.min(...[0, 1, 2].map(() => cost(() => run(size))));
  const small = least(n / 4);
  const whole = least(n);
  return { ok: whole <= 8 * small + 40, said: `${Math.round(small)} ms for a quarter, ${Math.round(whole)} ms for the whole` };
};
