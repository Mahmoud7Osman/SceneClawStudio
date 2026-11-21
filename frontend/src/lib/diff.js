// Minimal line diff (LCS). Returns [{ type: ' ' | '+' | '-', text }].
export function diffLines(a, b) {
  const A = a.split('\n'), B = b.split('\n');
  if (A.length * B.length > 4e6) return [{ type: ' ', text: '(files too large to diff)' }];
  const n = A.length, m = B.length; const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push({ type: ' ', text: A[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ type: '-', text: A[i++] });
    else out.push({ type: '+', text: B[j++] });
  }
  while (i < n) out.push({ type: '-', text: A[i++] });
  while (j < m) out.push({ type: '+', text: B[j++] });
  return out;
}
