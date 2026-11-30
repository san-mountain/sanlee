// 사이트에 실을 글·작업 목록을 만든다: 관리 화면에서 '숨기기'를 켠 것(hidden: true)은 뺀다.
// 사이트 화면은 원본(src/content/poems.json, works.json) 대신 이 파일(src/content/public/)을 읽으므로,
// 숨긴 글·작업은 사이트의 화면 코드에도 아예 들어가지 않는다(내려받는 양도 그만큼 줄어든다).
// next.config.ts가 dev·build 때마다 부르고, `node scripts/public-content.mjs` 로 직접 돌려도 된다.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const visible = (items) => items.filter((it) => it.hidden !== true);

export function writePublicContent(root = ROOT) {
  const out = join(root, "src/content/public");
  mkdirSync(out, { recursive: true });
  for (const name of ["poems.json", "works.json"]) {
    const items = JSON.parse(readFileSync(join(root, "src/content", name), "utf8"));
    const text = JSON.stringify(visible(items), null, 2) + "\n";
    const file = join(out, name);
    // 같으면 다시 쓰지 않는다(dev 서버가 괜히 다시 만들지 않게)
    if (!existsSync(file) || readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) writePublicContent();
