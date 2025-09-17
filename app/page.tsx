"use client";
import React, { useEffect, useMemo, useState } from "react";

/** =========================================================
 *  CardioOnco — App completa (MVP sin librerías externas)
 *  - Pestañas: Paciente | Riesgo & Monitorización | Farmacia (SEFH)
 *  - Riesgo cardio-oncológico (reglas simplificadas inspiradas HFA-ICOS)
 *  - Plan de monitorización por agentes (antraciclinas, HER2, ICI, VEGFi, RT, FP)
 *  - Buscador SEFH “completo”: por fármaco y (opcional) fármaco concomitante
 *  - Auto-alertas SEFH en Paciente a partir de “Fármacos del plan”
 *  - Exportar a PDF (imprimir/guardar)
 *  Aviso: uso educativo. Requiere validación clínica local.
 *  ========================================================= */

type SefhInteraction = {
  raw_text: string;
  // Si tu JSON incluye pagina, lo mostramos:
  source_page?: number | string;
};

type SefhItem = {
  drug: string;
  interactions: SefhInteraction[];
  source: string; // "SEFH — ..."
  source_page?: number | string; // algunas extracciones lo traen al nivel raíz
};

type Sex = "F" | "M" | "";
type AgentKey = "ANTRACICLINAS" | "ANTIHER2" | "ICI" | "VEGFI" | "FLUOROPIRIMIDINAS" | "RT_TORACICA" | "OTROS";

const AGENTS: { key: AgentKey; label: string }[] = [
  { key: "ANTRACICLINAS", label: "Antraciclinas (doxo/epi/dauno…)" },
  { key: "ANTIHER2", label: "Anti-HER2 (trastuzumab/pertuzumab…)" },
  { key: "ICI", label: "Inhibidores checkpoint (PD-1/PD-L1/CTLA-4)" },
  { key: "VEGFI", label: "Anti-VEGF/VEGFi (bevacizumab, TKI…)" },
  { key: "FLUOROPIRIMIDINAS", label: "Fluoropirimidinas (5-FU, capecitabina)" },
  { key: "RT_TORACICA", label: "Radioterapia (corazón en campo)" },
  { key: "OTROS", label: "Otros" },
];

type RiskBin = "Bajo" | "Moderado" | "Alto" | "Muy alto";

type Patient = {
  nombre: string;
  edad: number | null;
  sexo: Sex;
  antecedentesECV: boolean;
  frcv: { hta: boolean; dm: boolean; dislipemia: boolean; tabaquismo: boolean; obesidad: boolean };
  fevi: number | null;
  slgReduccionRelativa: number | null;
  troponinaAlta: boolean;
  pnatriureticosAltos: boolean;
  agentes: AgentKey[];
  doxoEquivAcumulada: number | null;
  combinacionICI: boolean;
  RT_dosisMediaCorazon: number | null;
  QTcProlongado: boolean;
  farmacosTexto: string; // coma-separados
};

const initialPatient: Patient = {
  nombre: "",
  edad: null,
  sexo: "",
  antecedentesECV: false,
  frcv: { hta: false, dm: false, dislipemia: false, tabaquismo: false, obesidad: false },
  fevi: null,
  slgReduccionRelativa: null,
  troponinaAlta: false,
  pnatriureticosAltos: false,
  agentes: [],
  doxoEquivAcumulada: null,
  combinacionICI: false,
  RT_dosisMediaCorazon: null,
  QTcProlongado: false,
  farmacosTexto: "",
};

/* ========= Riesgo simplificado (inspirado en HFA-ICOS) ========= */
function estimateRisk(p: Patient): RiskBin {
  let score = 0;
  if (p.antecedentesECV) score += 4;
  const frcvCount = Object.values(p.frcv).filter(Boolean).length;
  score += Math.min(frcvCount, 2);
  if (p.troponinaAlta) score += 3;
  if (p.pnatriureticosAltos) score += 2;

  if (typeof p.fevi === "number") {
    if (p.fevi < 50) score += 4;
    else if (p.fevi <= 54) score += 2;
  }
  if (typeof p.slgReduccionRelativa === "number" && p.slgReduccionRelativa > 15) score += 2;

  if (p.agentes.includes("ANTRACICLINAS")) {
    if ((p.doxoEquivAcumulada ?? 0) >= 250) score += 2;
    if ((p.doxoEquivAcumulada ?? 0) >= 400) score += 3;
  }
  if (p.agentes.includes("ANTIHER2")) score += 2;
  if (p.agentes.includes("ICI")) score += 2;
  if (p.combinacionICI) score += 2;
  if (p.agentes.includes("VEGFI")) score += 1;
  if (p.agentes.includes("FLUOROPIRIMIDINAS")) score += 1;
  if (p.agentes.includes("RT_TORACICA")) {
    if ((p.RT_dosisMediaCorazon ?? 0) >= 15) score += 2;
  }
  if (p.QTcProlongado) score += 2;

  if (score >= 10) return "Muy alto";
  if (score >= 7) return "Alto";
  if (score >= 4) return "Moderado";
  return "Bajo";
}

/* ========= Plan de monitorización (MVP legible) ========= */
type PlanRow = { when: string; what: string; why: string };

function makeMonitoringPlan(p: Patient): { risk: RiskBin; rows: PlanRow[] } {
  const risk = estimateRisk(p);
  const rows: PlanRow[] = [];

  rows.push({
    when: "Basal",
    what: "ECG, Eco (FEVI ± SLG), cTn ± PN si se usarán durante el seguimiento",
    why: "Estratificación inicial",
  });

  const isHigh = risk === "Alto" || risk === "Muy alto";

  if (p.agentes.includes("ANTRACICLINAS")) {
    rows.push({
      when: "Durante antraciclinas",
      what: isHigh ? "Eco cada 2 ciclos + cTn/PN cada 2 ciclos" : "cTn/PN cada 2 ciclos; Eco si ≥250 mg/m²",
      why: "Detección de daño subclínico",
    });
    rows.push({
      when: "Post-antraciclinas",
      what: isHigh ? "Eco a 3 y 12 meses; cTn/PN a 3 y 12 meses" : "Eco a 12 meses (± cTn/PN a 3 meses)",
      why: "Seguimiento subagudo",
    });
  }

  if (p.agentes.includes("ANTIHER2")) {
    rows.push({
      when: "Anti-HER2 (1er año)",
      what: isHigh ? "Eco cada 3 meses (+ cTn/PN si alto riesgo)" : "Eco cada 3 meses",
      why: "Cardiotoxicidad tipo-II",
    });
    rows.push({
      when: "Anti-HER2 (≥2º año/metastásico)",
      what: isHigh ? "Eco cada 3–4 meses" : "Eco cada 6 meses si estable",
      why: "Vigilancia prolongada",
    });
  }

  if (p.agentes.includes("ICI")) {
    rows.push({ when: "ICI (inicio)", what: "Evaluación CV + ECG + cTn ± PN basales", why: "Miocarditis temprana" });
    rows.push({
      when: "ICI (C2–C4)",
      what: p.combinacionICI || isHigh ? "ECG + cTn en C2, C3, C4; valoración clínica" : "ECG + cTn en C2; valoración clínica",
      why: "Detección precoz",
    });
    rows.push({
      when: "ICI (prolongado)",
      what: "ECG + cTn cada 3 ciclos; si >12 meses, control cada 6–12 meses",
      why: "Vigilancia continua",
    });
  }

  if (p.agentes.includes("VEGFI")) {
    rows.push({
      when: "VEGFi",
      what: "PA en cada visita; manejo HTA; vigilar proteinuria; ECG si QTc/aritmias",
      why: "Toxicidad vascular/QTc",
    });
  }

  if (p.agentes.includes("FLUOROPIRIMIDINAS")) {
    rows.push({
      when: "Fluoropirimidinas",
      what: "Evaluación isquémica según riesgo; ECG si síntomas; Eco basal si ECV previa",
      why: "Vasoespasmo/isquemia",
    });
  }

  if (p.agentes.includes("RT_TORACICA")) {
    rows.push({
      when: "RT (fin de tratamiento)",
      what: "Cribado SCORE2/SCORE2-OP; PA, lípidos, HbA1c; prevención secundaria si procede",
      why: "Riesgo CV tardío (5–10 años)",
    });
    rows.push({
      when: "RT (largo plazo)",
      what: "Seguimiento anual FRCV; considerar Eco seriada según riesgo",
      why: "EAC/IC tardías",
    });
  }

  if (typeof p.slgReduccionRelativa === "number" && p.slgReduccionRelativa > 15) {
    rows.push({ when: "Hallazgo: SLG ↓>15%", what: "Valorar IECA/ARA-II/BB y vigilancia estrecha", why: "DC-RTC subclínica" });
  }
  if (typeof p.fevi === "number" && p.fevi < 50) {
    rows.push({ when: "FEVI <50%", what: "Tratar IC; discutir en EMD modificar/suspender cardiotóxico", why: "Seguridad del paciente" });
  }
  if (p.troponinaAlta || p.pnatriureticosAltos) {
    rows.push({ when: "Biomarcadores elevados", what: "Confirmar, repetir y correlacionar; intensificar vigilancia", why: "Detección de daño" });
  }

  return { risk, rows };
}

/* ========= Estilos básicos ========= */
const box: React.CSSProperties = { maxWidth: 1040, margin: "30px auto", padding: 16, fontFamily: "system-ui, Arial" };
const row: React.CSSProperties = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 };
const full: React.CSSProperties = { gridColumn: "1 / -1" };
const tabsRow: React.CSSProperties = { display: "flex", gap: 8, marginBottom: 16 };
const tabBtn = (active: boolean): React.CSSProperties => ({
  padding: "10px 14px",
  borderRadius: 8,
  border: "1px solid #ccc",
  background: active ? "#111" : "#f6f6f6",
  color: active ? "white" : "#111",
  cursor: "pointer",
});
const card: React.CSSProperties = { border: "1px solid #ddd", borderRadius: 12, padding: 16, marginTop: 12 };

/* ========= App ========= */
export default function Page() {
  const [tab, setTab] = useState<"paciente" | "riesgo" | "farmacia">("paciente");
  const [p, setP] = useState<Patient>(initialPatient);

  // ====== CARGA SEFH ======
  const [sefhData, setSefhData] = useState<SefhItem[]>([]);
  const [sefhError, setSefhError] = useState("");
  useEffect(() => {
    fetch("/data/sefh_interactions.json")
      .then((r) => r.json())
      .then((json) => setSefhData(json))
      .catch(() => setSefhError("No se pudo cargar SEFH. Crea public/data/sefh_interactions.json"));
  }, []);

  // ====== BUSCADOR SEFH COMPLETO (Farmacia) ======
  const [qDrug, setQDrug] = useState("");
  const [qWith, setQWith] = useState(""); // concomitante opcional
  const [exact, setExact] = useState(false);

  const searchResults = useMemo(() => {
    const name = qDrug.trim().toUpperCase();
    const withTerm = qWith.trim().toUpperCase();
    if (!name) return [];
    // 1) Filtra por nombre del medicamento
    const baseMatches = sefhData.filter((d) =>
      exact ? d.drug === name : d.drug.includes(name)
    );
    if (!withTerm) return baseMatches;

    // 2) Si hay concomitante, filtra interacciones que lo mencionen
    return baseMatches
      .map((item) => ({
        ...item,
        interactions: item.interactions.filter((it) =>
          it.raw_text.toUpperCase().includes(withTerm)
        ),
      }))
      .filter((i) => i.interactions.length > 0);
  }, [qDrug, qWith, exact, sefhData]);

  // ====== AUTO-ALERTAS (Paciente → fármacos del plan) ======
  const autoAlerts = useMemo(() => {
    if (!p.farmacosTexto) return [];
    const tokens = p.farmacosTexto
      .split(",")
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    const matches: SefhItem[] = [];
    tokens.forEach((tok) => {
      const found = sefhData.filter((d) => d.drug.includes(tok));
      found.forEach((f) => {
        if (!matches.find((m) => m.drug === f.drug)) matches.push(f);
      });
    });
    return matches;
  }, [p.farmacosTexto, sefhData]);

  // ====== Riesgo y plan ======
  const { risk, rows } = useMemo(() => makeMonitoringPlan(p), [p]);

  // ====== Helpers ======
  const update = <K extends keyof Patient>(k: K, v: Patient[K]) => setP((prev) => ({ ...prev, [k]: v }));
  const toggleAgent = (a: AgentKey) =>
    setP((prev) => ({
      ...prev,
      agentes: prev.agentes.includes(a) ? prev.agentes.filter((x) => x !== a) : [...prev.agentes, a],
    }));

  // ====== Exportar a PDF (Print) ======
  const handleExport = () => {
    window.print(); // Abre diálogo para imprimir/guardar como PDF
  };

  return (
    <main style={box}>
      <h1 style={{ fontSize: 28, marginBottom: 12 }}>CardioOnco — MVP (SEC/SEFH)</h1>

      {/* Pestañas */}
      <div style={tabsRow}>
        <button onClick={() => setTab("paciente")} style={tabBtn(tab === "paciente")}>Paciente</button>
        <button onClick={() => setTab("riesgo")} style={tabBtn(tab === "riesgo")}>Riesgo & Monitorización</button>
        <button onClick={() => setTab("farmacia")} style={tabBtn(tab === "farmacia")}>Farmacia (SEFH)</button>
        <div style={{ marginLeft: "auto" }}>
          <button onClick={handleExport} style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #222", background: "#111", color: "white", cursor: "pointer" }}>
            Exportar informe (PDF)
          </button>
        </div>
      </div>

      {/* ========== PACIENTE ========== */}
      {tab === "paciente" && (
        <section>
          <div style={card}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>Datos del paciente</div>
            <div style={row as any}>
              <div>
                <label>Nombre</label>
                <input
                  value={p.nombre}
                  onChange={(e) => update("nombre", e.target.value)}
                  placeholder="Paciente"
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #ccc" }}
                />
              </div>
              <div>
                <label>Edad</label>
                <input
                  type="number"
                  value={p.edad ?? ""}
                  onChange={(e) => update("edad", e.target.value ? Number(e.target.value) : null)}
                  placeholder="ej. 62"
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #ccc" }}
                />
              </div>
              <div>
                <label>Sexo</label>
                <select
                  value={p.sexo}
                  onChange={(e) => update("sexo", e.target.value as Sex)}
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #ccc" }}
                >
                  <option value="">—</option>
                  <option value="F">Femenino</option>
                  <option value="M">Masculino</option>
                </select>
              </div>
              <div>
                <label>FEVI %</label>
                <input
                  type="number"
                  value={p.fevi ?? ""}
                  onChange={(e) => update("fevi", e.target.value ? Number(e.target.value) : null)}
                  placeholder="ej. 60"
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #ccc" }}
                />
              </div>
              <div>
                <label>SLG — reducción relativa %</label>
                <input
                  type="number"
                  value={p.slgReduccionRelativa ?? ""}
                  onChange={(e) => update("slgReduccionRelativa", e.target.value ? Number(e.target.value) : null)}
                  placeholder="ej. 18"
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #ccc" }}
                />
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  id="troponina"
                  type="checkbox"
                  checked={p.troponinaAlta}
                  onChange={(e) => update("troponinaAlta", e.target.checked)}
                />
                <label htmlFor="troponina">Troponina elevada</label>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  id="pn"
                  type="checkbox"
                  checked={p.pnatriureticosAltos}
                  onChange={(e) => update("pnatriureticosAltos", e.target.checked)}
                />
                <label htmlFor="pn">PN (BNP/NT-proBNP) elevados</label>
              </div>
              <div style={full as any}>
                <label>FRCV</label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 6 }}>
                  {(["hta", "dm", "dislipemia", "tabaquismo", "obesidad"] as const).map((k) => (
                    <label key={k} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <input
                        type="checkbox"
                        checked={p.frcv[k]}
                        onChange={(e) => update("frcv", { ...p.frcv, [k]: e.target.checked })}
                      />
                      <span style={{ textTransform: "capitalize" }}>{k}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div style={card}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>Terapia oncológica</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {AGENTS.map((a) => {
                const active = p.agentes.includes(a.key);
                return (
                  <button
                    key={a.key}
                    onClick={() => toggleAgent(a.key)}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 20,
                      border: "1px solid #999",
                      background: active ? "#111" : "#fff",
                      color: active ? "#fff" : "#111",
                      cursor: "pointer",
                    }}
                  >
                    {a.label}
                  </button>
                );
              })}
            </div>

            <div style={{ ...row, marginTop: 12 } as any}>
              <div>
                <label>Dosis doxo-equiv. (mg/m²)</label>
                <input
                  type="number"
                  value={p.doxoEquivAcumulada ?? ""}
                  onChange={(e) => update("doxoEquivAcumulada", e.target.value ? Number(e.target.value) : null)}
                  placeholder="ej. 300"
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #ccc" }}
                />
              </div>
              <div>
                <label>RT — dosis media corazón (Gy)</label>
                <input
                  type="number"
                  value={p.RT_dosisMediaCorazon ?? ""}
                  onChange={(e) => update("RT_dosisMediaCorazon", e.target.value ? Number(e.target.value) : null)}
                  placeholder="ej. 15"
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #ccc" }}
                />
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  id="combICI"
                  type="checkbox"
                  checked={p.combinacionICI}
                  onChange={(e) => update("combinacionICI", e.target.checked)}
                />
                <label htmlFor="combICI">Combinación ICI o ICI + cardiotóxico</label>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  id="qtc"
                  type="checkbox"
                  checked={p.QTcProlongado}
                  onChange={(e) => update("QTcProlongado", e.target.checked)}
                />
                <label htmlFor="qtc">QTc prolongado</label>
              </div>
            </div>
          </div>

          <div style={card}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>Fármacos del plan (SEFH auto-alertas)</div>
            <div>
              <textarea
                value={p.farmacosTexto}
                onChange={(e) => update("farmacosTexto", e.target.value)}
                placeholder="Escribe fármacos separados por comas. Ej.: DOXORUBICINA, TRASTUZUMAB, SUNITINIB"
                rows={3}
                style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #ccc" }}
              />
            </div>
            {!!sefhError && <div style={{ color: "crimson", marginTop: 8 }}>{sefhError}</div>}
            {autoAlerts.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>Interacciones según SEFH:</div>
                {autoAlerts.map((item) => (
                  <div key={item.drug} style={{ border: "1px dashed #bbb", borderRadius: 10, padding: 10, marginTop: 8 }}>
                    <div style={{ fontWeight: 600 }}>{item.drug}</div>
                    <ul style={{ paddingLeft: 18, margin: 0 }}>
                      {item.interactions.map((it, idx) => (
                        <li key={idx} style={{ marginBottom: 6 }}>
                          {it.raw_text}
                          {typeof it.source_page !== "undefined" && (
                            <span style={{ color: "#666" }}> (pág. {it.source_page})</span>
                          )}
                        </li>
                      ))}
                    </ul>
                    <div style={{ fontSize: 12, color: "#666", marginTop: 4 }}>Fuente: {item.source}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ========== RIESGO & MONITORIZACIÓN ========== */}
      {tab === "riesgo" && (
        <section>
          <div style={card}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>
              Resultado:{" "}
              <span
                style={{
                  padding: "4px 10px",
                  borderRadius: 999,
                  background:
                    risk === "Muy alto" ? "#ef4444" : risk === "Alto" ? "#f97316" : risk === "Moderado" ? "#f59e0b" : "#10b981",
                  color: "white",
                }}
              >
                Riesgo {risk}
              </span>
            </div>
            <div style={{ color: "#555" }}>
              Este resultado es orientativo (MVP). Valide con guías oficiales y protocolo local.
            </div>
          </div>

          <div style={card}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>Plan de monitorización sugerido</div>
            <div>
              {rows.map((r, i) => (
                <div key={i} style={{ display: "grid", gridTemplateColumns: "1.2fr 2fr 1.2fr", gap: 10, padding: "10px 0", borderBottom: "1px solid #eee" }}>
                  <div><b>{r.when}</b></div>
                  <div>{r.what}</div>
                  <div style={{ color: "#666" }}>{r.why}</div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ========== FARMACIA (SEFH) — BUSCADOR COMPLETO ========== */}
      {tab === "farmacia" && (
        <section>
          <div style={card}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>Buscador SEFH (completo)</div>
            <div style={{ color: "#555", marginBottom: 10 }}>
              1) Escribe el <b>medicamento</b> (MAYÚSCULAS). 2) Opcional: escribe un <b>fármaco concomitante</b> para filtrar interacciones que lo mencionen.
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 8, marginBottom: 12 }}>
              <input
                value={qDrug}
                onChange={(e) => setQDrug(e.target.value)}
                placeholder="Medicamento (ej.: DOXORUBICINA)"
                style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #ccc" }}
              />
              <input
                value={qWith}
                onChange={(e) => setQWith(e.target.value)}
                placeholder="Concomitante (opcional, ej.: WARFARINA)"
                style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #ccc" }}
              />
              <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} />
                Coincidencia exacta
              </label>
            </div>

            {!!sefhError && <div style={{ color: "crimson" }}>{sefhError}</div>}

            {qDrug && searchResults.length === 0 && !sefhError && (
              <div style={{ color: "#666" }}>Sin resultados. Prueba en MAYÚSCULAS o desmarca “coincidencia exacta”.</div>
            )}

            {searchResults.map((item) => (
              <div key={item.drug} style={{ border: "1px dashed #bbb", borderRadius: 10, padding: 10, marginTop: 8 }}>
                <div style={{ fontWeight: 600 }}>{item.drug} — SEFH</div>
                <ul style={{ paddingLeft: 18, margin: 0 }}>
                  {item.interactions.map((it, idx) => (
                    <li key={idx} style={{ marginBottom: 6 }}>
                      {it.raw_text}
                      {typeof it.source_page !== "undefined" && (
                        <span style={{ color: "#666" }}> (pág. {it.source_page})</span>
                      )}
                    </li>
                  ))}
                </ul>
                <div style={{ fontSize: 12, color: "#666", marginTop: 4 }}>
                  Fuente: {item.source}
                  {typeof item.source_page !== "undefined" && <> — pág. {item.source_page}</>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div style={{ fontSize: 12, color: "#666", marginTop: 16 }}>
        © {new Date().getFullYear()} CardioOnco (MVP). Uso educativo; no sustituye el juicio clínico ni las guías oficiales SEC/SEFH.
      </div>
    </main>
  );
}
