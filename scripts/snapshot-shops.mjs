// 빌드 직전에 실행: Supabase에서 공개 가게 목록을 받아 public/shops-snapshot.json 으로 저장한다.
// 무료 플랜 Supabase가 일시정지되면 주민 화면이 이 파일로 목록을 대신 보여준다 (src/data/shopsStore.ts).
//
// Supabase에 접속할 수 없으면 빌드를 실패시킨다. Vercel은 빌드가 실패하면 직전 배포를 그대로 두므로,
// 마지막으로 잘 받아 둔 스냅샷이 계속 서비스된다 (오래되거나 빈 목록으로 덮어쓰지 않기 위해).
// 로컬에서 환경변수 없이 빌드하려면 SNAPSHOT_OPTIONAL=1 을 주면 스냅샷 없이 진행한다.
import { mkdir, writeFile } from "node:fs/promises";
import process from "node:process";

const OUT_FILE = "public/shops-snapshot.json";
const SELECT_COLS =
  "id,name,category,address,address_detail,intro,phone,note,dong,sort_order,updated_at";

class SnapshotError extends Error {}

async function main() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new SnapshotError("SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY 환경변수가 없습니다.");
  }

  const query = new URLSearchParams({
    select: SELECT_COLS,
    deleted_at: "is.null",
    order: "sort_order.asc,created_at.asc",
  });

  let res;
  try {
    res = await fetch(`${url.replace(/\/$/, "")}/rest/v1/shops?${query}`, {
      headers: { apikey: key },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new SnapshotError(
      `Supabase에 접속할 수 없습니다 (${error?.cause?.code ?? error?.message ?? error})`,
    );
  }
  if (!res.ok) throw new SnapshotError(`가게 목록 조회 실패 (HTTP ${res.status})`);

  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new SnapshotError("가게 목록이 비어 있습니다. 빈 목록으로 덮어쓰지 않도록 중단합니다.");
  }

  // shopsStore.ts 의 mapRow 와 같은 모양 (ShopRecord)
  const shops = rows.map((r) => ({
    id: r.id,
    name: r.name,
    category: r.category,
    address: r.address ?? "",
    addressDetail: r.address_detail ?? "",
    intro: r.intro ?? "",
    phone: r.phone ?? "",
    note: r.note ?? "",
    dong: r.dong ?? "",
    updatedAt: r.updated_at,
  }));

  await mkdir("public", { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify({ generatedAt: new Date().toISOString(), shops }));
  console.log(`[snapshot] ${shops.length}개 가게를 ${OUT_FILE} 에 저장했습니다.`);
}

try {
  await main();
} catch (error) {
  if (!(error instanceof SnapshotError)) throw error;
  if (process.env.SNAPSHOT_OPTIONAL === "1") {
    console.warn(`[snapshot] 건너뜀: ${error.message}`);
  } else {
    console.error(`[snapshot] ${error.message}`);
    console.error(
      "[snapshot] Supabase가 일시정지됐다면 대시보드에서 복구한 뒤 다시 배포하세요. 직전 배포는 그대로 유지됩니다.",
    );
    process.exitCode = 1;
  }
}
