import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { deleteUserBtScript, getUserBtScripts, saveUserBtScript } from "@/lib/btStorage";
import { parsePineInputs } from "@/lib/btEngine";
import type { BtLanguage } from "@/lib/btTypes";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  const scripts = await getUserBtScripts(auth.user.id);
  return NextResponse.json({ success: true, scripts });
}

export async function POST(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  try {
    const body = await req.json();
    const langRaw = String(body.language || "PINE").toUpperCase();
    const language: BtLanguage = ["PINE", "JS", "PYTHON", "MQL5"].includes(langRaw) ? (langRaw as BtLanguage) : "PINE";
    const code = String(body.code || "");
    if (!code.trim()) {
      return NextResponse.json({ success: false, error: "Script code is empty" }, { status: 400 });
    }
    const saved = await saveUserBtScript(auth.user.id, {
      id: body.id ? String(body.id) : "",
      name: String(body.name || "Untitled Script"),
      description: String(body.description || ""),
      language,
      code,
      defaultParams: body.defaultParams && typeof body.defaultParams === "object" ? body.defaultParams : undefined,
    });
    const parsedInputs = language === "PINE" || language === "MQL5" ? parsePineInputs(code) : [];
    return NextResponse.json({ success: true, script: saved, inputs: parsedInputs });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Failed to save script" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("id") || "";
  const ok = await deleteUserBtScript(auth.user.id, id);
  return NextResponse.json({ success: ok });
}
