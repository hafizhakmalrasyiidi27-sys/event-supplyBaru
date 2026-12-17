const CREDENTIAL_FIELD =
  /^(?:access[_-]?token|refresh[_-]?token|token|api[_-]?key|client[_-]?secret|password|sig|signature|x-amz-(?:credential|signature|security-token)|x-goog-(?:credential|signature))$/i;

export function hasRecognizedEvidenceCredentials(evidence) {
  if (typeof evidence !== 'string') return false;

  if (/\bauthorization\s*:\s*(?:basic|bearer)\s+\S+/i.test(evidence) ||
      /\b(?:password|access[_-]?token|api[_-]?key|client[_-]?secret)\s*[:=]\s*\S+/i.test(evidence) ||
      /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(evidence)) {
    return true;
  }

  for (const [link] of evidence.matchAll(/\b[a-z][a-z\d+.-]*:\/\/[^\s<>"']+/gi)) {
    let url;
    try {
      url = new URL(link);
    } catch {
      continue;
    }
    const keys = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()];
    if (url.username || url.password || keys.some(key => CREDENTIAL_FIELD.test(key))) return true;
  }
  return false;
}
