export function BrandLogo({ onDark = false }: { onDark?: boolean }) {
  return (
    <span
      className={
        onDark
          ? "agentnest-wordmark agentnest-wordmark--on-dark"
          : "agentnest-wordmark"
      }
      role="img"
      aria-label="AgentNest"
    />
  );
}

export function BrandMark() {
  return <span className="agentnest-mark" aria-hidden="true" />;
}
