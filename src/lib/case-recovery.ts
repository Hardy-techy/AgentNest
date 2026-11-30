export const legacyCaseBackupPrefix = "agentcourt.shared.backup.";
const transactionPrefix = "agentnest.case.transaction.";
const transactionHash = /^0x[0-9a-f]{64}$/i;

export function migrateCaseBackups(storage: Storage) {
  for (const key of Object.keys(storage)) {
    if (!key.startsWith(legacyCaseBackupPrefix)) continue;
    try {
      const backup = JSON.parse(storage.getItem(key) ?? "null");
      const hash =
        backup?.proposed?.pending?.hash ?? backup?.base?.pending?.hash;
      if (typeof hash === "string" && transactionHash.test(hash)) {
        const target =
          transactionPrefix + key.slice(legacyCaseBackupPrefix.length);
        if (!storage.getItem(target)) storage.setItem(target, hash);
      }
    } catch {
      // Unreadable or expired backups can still be removed.
    } finally {
      storage.removeItem(key);
    }
  }
}

export function caseTransaction(storage: Storage, id: string) {
  const hash = storage.getItem(transactionPrefix + id);
  return hash && transactionHash.test(hash) ? hash : undefined;
}

export function rememberCaseTransaction(
  storage: Storage,
  id: string,
  hash?: string,
) {
  const key = transactionPrefix + id;
  if (hash && transactionHash.test(hash)) storage.setItem(key, hash);
  else storage.removeItem(key);
}
