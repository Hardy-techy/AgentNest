import { readFile } from "node:fs/promises";
import { ImageResponse } from "next/og";

export const size = { width: 80, height: 80 };
export const contentType = "image/png";

export default async function Icon() {
  const png = await readFile("public/brand/agentnest-logo-lavender.png");
  return new ImageResponse(
    <div
      style={{ display: "flex", position: "relative", width: 80, height: 80 }}
    >
      {/* Frame the stacked mark inside the supplied lockup. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`data:image/png;base64,${png.toString("base64")}`}
        alt=""
        width={543}
        height={181}
        style={{ position: "absolute", left: -81, top: -54 }}
      />
    </div>,
    size,
  );
}
