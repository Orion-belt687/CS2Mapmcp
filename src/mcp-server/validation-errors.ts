import { z } from 'zod';

type Issue = z.core.$ZodIssue;

function relevantIssues(issues: readonly Issue[], prefix: PropertyKey[] = []): Issue[] {
  return issues.flatMap(issue => {
    const path = [...prefix, ...issue.path];
    if (issue.code !== 'invalid_union' || !issue.errors.length) return [{ ...issue, path }];
    const branches = issue.errors.map(errors => relevantIssues(errors, path));
    // Prefer the requested operation/entity variant, then the fewest field errors.
    const mismatchCount = (branch: Issue[]) => branch.filter(error =>
      ['type', 'className'].includes(String(error.path.at(-1))) &&
      (error.code === 'invalid_value' || error.code === 'invalid_union')).length;
    branches.sort((a, b) => mismatchCount(a) - mismatchCount(b) || a.length - b.length);
    return branches[0];
  });
}

export function validationSummary(error: z.ZodError): string {
  const issues = relevantIssues(error.issues).flatMap(issue => issue.code === 'unrecognized_keys'
    ? issue.keys.map(key => ({ path: [...issue.path, key], message: 'Unrecognized key' }))
    : [issue]);
  return issues.slice(0, 3).map(issue => {
    const path = issue.path.reduce<string>((text, part) => typeof part === 'number'
      ? `${text}[${part}]` : `${text}${text ? '.' : ''}${String(part)}`, '');
    return `${path || '(root)'}: ${issue.message.slice(0, 240)}`;
  }).join('\n');
}
