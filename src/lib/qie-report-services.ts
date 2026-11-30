export const qieReportRelease = "qie-report-verified-v1";

export const qieReportServices = {
  wallet: {
    id: "15a46bb1-ccac-40db-81da-d61ad23fb0d0",
    title: "Wallet Exposure & Activity Review",
  },
  contract: {
    id: "92d9a8af-280b-46e2-a3d1-b6a961a597c8",
    title: "Contract Control & Safety Review",
  },
  lending: {
    id: "6e65176f-e5ea-43e8-bd2c-fa5ff26b7b5a",
    title: "QIELend Liquidation Stress Test",
  },
  validator: {
    id: "0a3aeec9-a5fb-4a7c-a486-7bd5c2fb3d42",
    title: "Delegation Readiness Review",
  },
} as const;

export function qieReportKind(id: string, title?: string) {
  return (
    Object.keys(qieReportServices) as (keyof typeof qieReportServices)[]
  ).find(
    (kind) =>
      qieReportServices[kind].id === id &&
      (title === undefined || qieReportServices[kind].title === title),
  );
}
