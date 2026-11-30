import type { NextConfig } from "next";
import { execFileSync } from "node:child_process";

// 사이트에 실을 글·작업 목록(관리 화면에서 숨긴 것을 뺀 것)을 src/content/public/ 에 만든다. dev·build 때마다 먼저 돈다
execFileSync(process.execPath, ["scripts/public-content.mjs"], { cwd: __dirname, stdio: "inherit" });

const nextConfig: NextConfig = {
  transpilePackages: ["three"],
  // 연락처는 About 페이지 아래로 합쳤다
  async redirects() {
    return [
      { source: "/contact", destination: "/about#contact", permanent: true },
      // 게임 작품 주소를 작품 이름으로 바꿨다. 예전 주소(QR 포함)도 그대로 들어온다
      { source: "/explore", destination: "/deleteseoul", permanent: true },
      { source: "/explore.webmanifest", destination: "/deleteseoul.webmanifest", permanent: true },
    ];
  },
};

export default nextConfig;
