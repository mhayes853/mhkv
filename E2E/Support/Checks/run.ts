export type CheckResult = {
  name: string;
  passed: boolean;
  error?: string;
};

export type Check = readonly [name: string, run: () => void];

export function runChecks(checks: readonly Check[]): CheckResult[] {
  return checks.map(([name, run]) => {
    try {
      run();
      return { name, passed: true };
    } catch (error) {
      return {
        name,
        passed: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
}
