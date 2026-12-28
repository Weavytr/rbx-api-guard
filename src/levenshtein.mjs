/**
 * Returns the Levenshtein edit distance between two strings.
 */
export function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[n];
}

function splitWords(name) {
  return name.match(/[A-Z]+(?=[A-Z][a-z]|$)|[A-Z]?[a-z]+|[0-9]+/g) || [];
}

/**
 * Finds the closest matching candidate name, or null when nothing is close enough.
 */
export function suggestClosest(target, candidates) {
  if (!target) return null;
  const lower = target.toLowerCase();
  const maxDist = Math.max(2, Math.floor(target.length * 0.4));

  let best = null;
  let bestDist = maxDist + 1;
  const list = Array.isArray(candidates) ? candidates : [...candidates];

  for (const candidate of list) {
    if (!candidate) continue;
    const candLower = candidate.toLowerCase();
    if (candLower === lower) return candidate;
    if (Math.abs(candidate.length - target.length) > maxDist) continue;
    const dist = levenshtein(lower, candLower);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }

  if (best) return best;

  // Fallback: match identical final CamelCase word (e.g. SetSpeed -> WalkSpeed)
  const targetWords = splitWords(target);
  const lastWord = targetWords.length > 0 ? targetWords[targetWords.length - 1].toLowerCase() : '';
  if (lastWord.length < 4) return null;

  let suffixBest = null;
  let suffixDist = Infinity;
  for (const candidate of list) {
    if (!candidate) continue;
    const words = splitWords(candidate);
    if (words.length === 0 || words[words.length - 1].toLowerCase() !== lastWord) continue;
    const dist = levenshtein(lower, candidate.toLowerCase());
    if (dist < suffixDist) {
      suffixDist = dist;
      suffixBest = candidate;
    }
  }

  return suffixBest;
}
