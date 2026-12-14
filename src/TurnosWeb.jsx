// ============================================================================
// Turnos web (08/12/2026, Luciana): pestaña para decidir qué ofrece la web de
// reservas en cada turno, contando MESAS libres, y aviso cuando quedan pocas.
// - Mesas por turno: 16. Aviso con 3 libres o menos (iguales en el script,
//   apps-script/TurnosWeb.js).
// - Con cabeceras: 1 mesa = hasta 3 personas, 2 = 6, 3 = 8, 4 o más = 9.
// - Cerrar: tabla "cierres" de Supabase (la misma que el Panel de turnos de la web).
// - Pocas mesas / decidido / horas extra: Firestore "turnosWeb/AAAA-MM-DD_turno".
//   "tope" = total de mesas ocupadas permitido: así lo que se ofrece baja solo
//   con cada reserva.
// - Si nadie contesta el aviso, el turno sigue abierto hasta llenarse.
// ============================================================================
import { useState, useEffect, useMemo } from "react";
import { collection, doc, onSnapshot, setDoc } from "firebase/firestore";

// Valores de partida: se cambian con la ruedita ⚙ (Firestore ajustesReservas/turnosWeb)
export const AJUSTES_INICIALES = { mesasPorTurno: 16, avisoMesas: 3, telegram: true };
const SUPABASE_URL = "https://tlfyjbwqcolwiwvvrrze.supabase.co";
const SUPABASE_KEY = "sb_publishable_08GcJ_BFM1rqQbA0pbpYuQ_a3daf8Hj";
const TURNOS = ["t1", "t2", "noche"];
const NOMBRE = { t1: "1º turno mediodía", t2: "2º turno mediodía", noche: "Noche" };
const DSEM = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
// Hasta qué hora se puede reservar online cada turno (para no avisar de turnos ya pasados)
const FIN_TURNO = { t1: "14:30", t2: "16:00", noche: "23:30" };

const C = {
  verde: "#2e7d32", verdeOsc: "#1b5e20", texto: "#1a2e1a", suave: "#4a7a4a", linea: "#c8e6c9", hueco: "#f5faf5",
  ab: "#2e7d32", abBg: "#e8f5e9", po: "#b26a00", poBg: "#fff3e0", ce: "#b71c1c", ceBg: "#ffebee", ex: "#1565c0", exBg: "#e3f2fd",
};

export const maxPaxPorMesas = (m) => (m <= 0 ? 0 : m === 1 ? 3 : m === 2 ? 6 : m === 3 ? 8 : 9);
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const deISO = (s) => { const [a, m, d] = s.split("-").map(Number); return new Date(a, m - 1, d); };
const nombreDia = (s) => { const d = deISO(s); return `${DSEM[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}`; };

async function supa(metodo, ruta, cuerpo) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${ruta}`, {
    method: metodo,
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, "Content-Type": "application/json" },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  if (!res.ok) throw new Error(await res.text());
  return metodo === "GET" ? res.json() : null;
}

// Todo lo que hace falta para saber cómo está cada turno: turnos y cierres de
// la web (Supabase), y lo decidido (Firestore). Se comparte entre la pestaña y el aviso.
export function useTurnosWeb(db) {
  const [horasWeb, setHorasWeb] = useState([]); // [{hora, dias:[0..6]}]
  const [cierres, setCierres] = useState([]);   // [{fecha, hora}]
  const [docs, setDocs] = useState({});         // id -> doc
  const [error, setError] = useState("");
  const [ajustes, setAjustes] = useState(AJUSTES_INICIALES);

  const recargarSupabase = async () => {
    try {
      const hoy = iso(new Date());
      const [t, c] = await Promise.all([
        supa("GET", "turnos?activo=eq.true&select=hora_inicio,dias"),
        supa("GET", `cierres?fecha=gte.${hoy}&select=fecha,hora`),
      ]);
      setHorasWeb(t.map((x) => ({ hora: String(x.hora_inicio).slice(0, 5), dias: String(x.dias).split(",").map((d) => Number(d.trim())) })));
      setCierres(c.map((x) => ({ fecha: x.fecha, hora: String(x.hora).slice(0, 5) })));
      setError("");
    } catch (e) {
      setError("No se pudo leer la web de reservas. Revisa la conexión.");
    }
  };

  useEffect(() => {
    recargarSupabase();
    const iv = setInterval(recargarSupabase, 60000);
    const unsub = onSnapshot(collection(db, "turnosWeb"), (snap) => {
      const d = {};
      snap.forEach((x) => { d[x.id] = x.data(); });
      setDocs(d);
    }, () => setError("No se pudo leer lo guardado de Turnos web."));
    const unsubAj = onSnapshot(doc(db, "ajustesReservas", "turnosWeb"), (x) => {
      setAjustes({ ...AJUSTES_INICIALES, ...(x.exists() ? x.data() : {}) });
    }, () => {});
    return () => { clearInterval(iv); unsub(); unsubAj(); };
  }, [db]);

  const guardarAjustes = (nuevos) => setDoc(doc(db, "ajustesReservas", "turnosWeb"), { ...nuevos, cuando: new Date().toISOString() }, { merge: true });
  return { horasWeb, cierres, docs, error, setCierres, recargarSupabase, ajustes, guardarAjustes };
}

// Estado de un turno un día
export function estadoTurno({ fecha, turno, reservas, horasWeb, cierres, docs, getTurno, mesasParaPax, mesasPorTurno }) {
  const wd = deISO(fecha).getDay();
  const d = docs[`${fecha}_${turno}`] || {};
  const extras = (d.extras || []).filter((h) => getTurno(h) === turno);
  const horas = [...new Set([...horasWeb.filter((h) => h.dias.includes(wd) && getTurno(h.hora) === turno).map((h) => h.hora), ...extras])].sort();
  const cerradas = horas.filter((h) => cierres.some((c) => c.fecha === fecha && c.hora === h));
  const ocupadas = reservas
    .filter((r) => r.fecha === fecha && r.estado !== "cancelada" && getTurno(r.hora) === turno)
    .reduce((s, r) => s + mesasParaPax(r.personas || 1, r.repartoMesas), 0);
  const libres = Math.max(0, (mesasPorTurno || AJUSTES_INICIALES.mesasPorTurno) - ocupadas);
  const limite = d.modo === "limite" && typeof d.tope === "number";
  // Con "Elegir mesas" se puede ofrecer más de las que quedan libres (14/12/2026, Luciana)
  const ofrece = limite ? Math.max(0, d.tope - ocupadas) : libres;
  const cerrado = horas.length > 0 && cerradas.length === horas.length;
  let est = "ab";
  if (cerrado) est = "ce"; else if (ofrece === 0) est = "co"; else if (limite) est = "po";
  return { fecha, turno, horas, extras, cerradas, ocupadas, libres, ofrece, est, decidido: !!d.decidido, doc: d, hayWeb: horas.length > 0 };
}

// Cuántas mesas sugerir (14/12/2026, Luciana): las libres más las que se
// suelen cancelar en ese turno. Se mira el mismo día de la semana y turno de
// las 8 semanas anteriores: media de mesas de reservas canceladas, redondeada.
export const MAX_OFRECER = 16;
export function sugerirMesas({ fecha, turno, reservas, getTurno, mesasParaPax, libres }) {
  const base = deISO(fecha);
  let total = 0, semanas = 0;
  for (let k = 1; k <= 8; k++) {
    const f = iso(new Date(base.getFullYear(), base.getMonth(), base.getDate() - 7 * k));
    const delDia = reservas.filter((r) => r.fecha === f && getTurno(r.hora) === turno);
    if (!delDia.length) continue;
    semanas++;
    total += delDia.filter((r) => r.estado === "cancelada").reduce((s, r) => s + mesasParaPax(r.personas || 1, r.repartoMesas), 0);
  }
  const cancelan = semanas ? Math.round(total / semanas) : 0;
  const n = Math.min(MAX_OFRECER, Math.max(1, libres + cancelan));
  const porque = cancelan > 0
    ? `quedan ${libres} libres y estos turnos se suelen cancelar ${cancelan} ${cancelan === 1 ? "mesa" : "mesas"}`
    : semanas ? `quedan ${libres} libres; estos turnos casi no tienen cancelaciones` : `quedan ${libres} libres`;
  return { n, cancelan, porque };
}

// Acciones (se usan en la pestaña y en el aviso)
export function accionesTurnosWeb(db, tw) {
  const guardarDoc = (fecha, turno, cambios) =>
    setDoc(doc(db, "turnosWeb", `${fecha}_${turno}`), { fecha, turno, ...cambios, cuando: new Date().toISOString() }, { merge: true });
  const abrirHoras = async (e) => {
    for (const h of e.cerradas) await supa("DELETE", `cierres?fecha=eq.${e.fecha}&hora=eq.${h}`);
    tw.setCierres((cs) => cs.filter((c) => !(c.fecha === e.fecha && e.cerradas.includes(c.hora))));
  };
  return {
    abierto: async (e) => { await abrirHoras(e); await guardarDoc(e.fecha, e.turno, { modo: "abierto", decidido: true }); },
    pocas: async (e, n) => {
      if (e.cerradas.length) await abrirHoras(e);
      await guardarDoc(e.fecha, e.turno, { modo: "limite", tope: e.ocupadas + Math.max(0, n), decidido: true });
    },
    cerrar: async (e) => {
      const faltan = e.horas.filter((h) => !e.cerradas.includes(h));
      for (const h of faltan) await supa("POST", "cierres", { fecha: e.fecha, hora: h });
      tw.setCierres((cs) => [...cs, ...faltan.map((h) => ({ fecha: e.fecha, hora: h }))]);
      await guardarDoc(e.fecha, e.turno, { decidido: true });
    },
    anadirExtra: async (fecha, turno, hora, extrasActuales) =>
      guardarDoc(fecha, turno, { extras: [...new Set([...(extrasActuales || []), hora])].sort() }),
    quitarExtra: async (fecha, turno, hora, extrasActuales) => {
      await guardarDoc(fecha, turno, { extras: (extrasActuales || []).filter((h) => h !== hora) });
      if (tw.cierres.some((c) => c.fecha === fecha && c.hora === hora)) {
        await supa("DELETE", `cierres?fecha=eq.${fecha}&hora=eq.${hora}`);
        tw.setCierres((cs) => cs.filter((c) => !(c.fecha === fecha && c.hora === hora)));
      }
    },
  };
}

const ESTILO = {
  ab: { color: C.ab, background: "transparent" }, po: { color: C.po, background: C.poBg },
  ce: { color: C.ce, background: "transparent", textDecoration: "line-through", opacity: 0.8 }, co: { color: C.ce, background: C.ceBg },
};
const textoCorto = (e) => {
  const h = e.horas[0] || "";
  if (e.est === "ce") return `${NOMBRE[e.turno].split(" ")[0]} · cerrado`;
  if (e.est === "co") return `${NOMBRE[e.turno].split(" ")[0]} · completo`;
  return `${NOMBRE[e.turno].split(" ")[0]} · ${e.ofrece} ${e.ofrece === 1 ? "mesa" : "mesas"}${h ? "" : ""}`;
};

function Seg({ valor, onElegir, deshabilitado }) {
  const ops = [["ab", "Abierto"], ["po", "Elegir mesas"], ["ce", "Cerrado"]];
  const col = { ab: C.ab, po: C.po, ce: C.ce };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", border: "1px solid #e3e8e3", borderRadius: 8, overflow: "hidden" }}>
      {ops.map(([k, n], i) => {
        const on = valor === k || (valor === "co" && k === "po");
        return (
          <button key={k} type="button" disabled={deshabilitado} onClick={() => onElegir(k)}
            style={{ border: "none", borderLeft: i ? "1px solid #e3e8e3" : "none", padding: "9px 4px", fontFamily: "'Jost', sans-serif", fontSize: 13, fontWeight: 500, cursor: deshabilitado ? "wait" : "pointer",
              background: on ? col[k] : "#fff", color: on ? "#fff" : "#6f7a72" }}>{n}</button>
        );
      })}
    </div>
  );
}

function Stepper({ valor, min, max, onCambiar, texto, deshabilitado, libres, sug }) {
  const b = { width: 30, height: 30, borderRadius: "50%", border: `1.5px solid ${C.po}`, background: "#fff", color: C.po, fontSize: 17, lineHeight: 1, cursor: "pointer" };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, background: C.poBg, color: C.po, borderRadius: 8, padding: "7px 10px", fontFamily: "'Jost', sans-serif", fontSize: 13, fontWeight: 500, flexWrap: "wrap" }}>
      <span style={{ flex: 1 }}>{texto}</span>
      <button type="button" style={b} disabled={deshabilitado || valor <= min} onClick={() => onCambiar(valor - 1)} aria-label="Menos">−</button>
      <span style={{ minWidth: 22, textAlign: "center", fontSize: 19 }}>{valor}</span>
      <button type="button" style={b} disabled={deshabilitado || valor >= max} onClick={() => onCambiar(valor + 1)} aria-label="Más">+</button>
      <span>{valor === 1 ? "mesa" : "mesas"}</span>
      <span style={{ width: "100%", fontWeight: 400, fontSize: 12 }}>Grupos de hasta {maxPaxPorMesas(valor)} personas. Bajan solas con cada reserva.</span>
      {libres !== undefined && valor > libres && <span style={{ width: "100%", fontWeight: 600, fontSize: 12, color: C.ce }}>Son {valor - libres} más de las que quedan libres ({libres}): por si alguien cancela.</span>}
      {sug && sug.n !== valor && (
        <span style={{ width: "100%", fontWeight: 400, fontSize: 12 }}>
          Sugerencia: <b>{sug.n} {sug.n === 1 ? "mesa" : "mesas"}</b> ({sug.porque}).{" "}
          <button type="button" disabled={deshabilitado} onClick={() => onCambiar(sug.n)} style={{ border: `1px solid ${C.po}`, background: "#fff", color: C.po, borderRadius: 6, padding: "1px 8px", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Usar</button>
        </span>
      )}
      {sug && sug.n === valor && <span style={{ width: "100%", fontWeight: 400, fontSize: 12 }}>Es lo que sugiero: {sug.porque}.</span>}
    </div>
  );
}

// ── Pestaña "Cerrar reservas" (antes "Turnos web") ────────────────────────────────────────────────────
export function TurnosWebVista({ db, reservas, getTurno, mesasParaPax, tw, mostrarToast }) {
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const [mes, setMes] = useState(() => new Date(hoy.getFullYear(), hoy.getMonth(), 1));
  const [sel, setSel] = useState(iso(hoy));
  const [ocupado, setOcupado] = useState(false);
  const [horaExtra, setHoraExtra] = useState("");
  const [verAjustes, setVerAjustes] = useState(false);
  const acc = useMemo(() => accionesTurnosWeb(db, tw), [db, tw]);
  const est = (fecha, turno) => estadoTurno({ fecha, turno, reservas, horasWeb: tw.horasWeb, cierres: tw.cierres, docs: tw.docs, getTurno, mesasParaPax, mesasPorTurno: tw.ajustes.mesasPorTurno });
  const sugerir = (e) => sugerirMesas({ fecha: e.fecha, turno: e.turno, reservas, getTurno, mesasParaPax, libres: e.libres });

  const hacer = async (f, ok) => {
    setOcupado(true);
    try { await f(); if (mostrarToast) mostrarToast(ok || "Guardado ✓"); }
    catch (e) { if (mostrarToast) mostrarToast("No se pudo guardar. Prueba otra vez.", "error"); }
    setOcupado(false);
  };

  const primer = new Date(mes.getFullYear(), mes.getMonth(), 1);
  const offset = (primer.getDay() + 6) % 7;
  const diasMes = new Date(mes.getFullYear(), mes.getMonth() + 1, 0).getDate();
  const celdas = [];
  for (let i = 0; i < offset; i++) celdas.push(null);
  for (let d = 1; d <= diasMes; d++) celdas.push(new Date(mes.getFullYear(), mes.getMonth(), d));

  const turnosSel = TURNOS.map((t) => est(sel, t)).filter((e) => e.hayWeb);
  // Estilo "opción A" (08/12/2026, Luciana): fondo blanco, letra normal, color solo en lo que hay que mirar
  const G = { tinta: "#26302a", gris: "#6f7a72", gris2: "#9aa39c", linea: "#e3e8e3", hueco: "#f6f8f6" };
  const fuente = { fontFamily: "'Jost', sans-serif", fontWeight: 400 };
  const tarjeta = { background: "#fff", borderRadius: 14, padding: 18, boxShadow: "0 8px 28px rgba(20,50,20,0.10)" };
  const colorEst = { ab: G.tinta, po: C.po, ce: C.ce, co: C.ce };
  const libTxt = (e) => (e.est === "ce" ? "cerrado" : e.est === "co" ? "completo" : e.est === "po" ? `${e.ofrece} en la web` : `${e.ofrece} ${e.ofrece === 1 ? "libre" : "libres"}`);
  const nombreCorto = { t1: "1º turno", t2: "2º turno", noche: "Noche" };
  const punto = (c) => <span style={{ display: "inline-block", width: 9, height: 9, borderRadius: "50%", background: c, marginRight: 5, verticalAlign: "middle" }} />;

  return (
    <div style={fuente}>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 18 }}>
        <div>
          <p style={{ fontSize: 11, letterSpacing: 3, color: C.suave, textTransform: "uppercase", marginBottom: 6 }}>Lo que ofrece la web de reservas</p>
          <h1 className="page-title" style={{ fontFamily: "'Playfair Display', serif", fontSize: 38, fontWeight: 700, color: C.verdeOsc, margin: 0, display: "flex", alignItems: "center", gap: 12 }}>
            Cerrar reservas
            <button type="button" onClick={() => setVerAjustes(true)} title="Configurar" aria-label="Configurar"
              style={{ border: `1px solid ${G.linea}`, background: "#fff", borderRadius: "50%", width: 40, height: 40, fontSize: 21, cursor: "pointer", color: C.verde, lineHeight: 1 }}>⚙</button>
          </h1>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, background: "#fff", borderRadius: 10, padding: "4px 6px", boxShadow: "0 2px 10px rgba(20,50,20,0.08)" }}>
          <button type="button" onClick={() => setMes(new Date(mes.getFullYear(), mes.getMonth() - 1, 1))} aria-label="Mes anterior"
            style={{ border: "none", background: "none", fontSize: 20, width: 34, height: 34, cursor: "pointer", color: G.gris }}>‹</button>
          <span style={{ minWidth: 150, textAlign: "center", textTransform: "capitalize", fontSize: 17, fontWeight: 500, color: G.tinta }}>{MESES[mes.getMonth()]} {mes.getFullYear()}</span>
          <button type="button" onClick={() => setMes(new Date(mes.getFullYear(), mes.getMonth() + 1, 1))} aria-label="Mes siguiente"
            style={{ border: "none", background: "none", fontSize: 20, width: 34, height: 34, cursor: "pointer", color: G.gris }}>›</button>
        </div>
      </div>
      {tw.error && <p style={{ color: C.ce, fontWeight: 500 }}>{tw.error}</p>}

      <div className="turnosweb-grid" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 340px", gap: 20, alignItems: "start" }}>
        <div style={tarjeta}>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13, color: G.gris, marginBottom: 12, alignItems: "center" }}>
            <span>{punto(G.gris2)}Abierto</span><span>{punto(C.po)}Mesas elegidas</span><span>{punto(C.ce)}Cerrado o completo</span><span>{punto(C.ex)}Hora añadida</span>
            <span>{tw.ajustes.mesasPorTurno} mesas por turno · 1 mesa = hasta 3 personas, 2 = 6, 3 = 8</span>
          </div>
          <div style={{ overflowX: "auto" }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7,minmax(104px,1fr))", minWidth: 740, borderTop: `1px solid ${G.linea}`, borderLeft: `1px solid ${G.linea}` }}>
              {["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((n) => (
                <span key={n} style={{ fontSize: 11, letterSpacing: 1.5, textTransform: "uppercase", color: G.gris, textAlign: "center", padding: "6px 0", fontWeight: 500, background: G.hueco, borderRight: `1px solid ${G.linea}`, borderBottom: `1px solid ${G.linea}` }}>{n}</span>
              ))}
              {celdas.map((d, i) => {
                const borde = { borderRight: `1px solid ${G.linea}`, borderBottom: `1px solid ${G.linea}` };
                if (!d) return <span key={"v" + i} style={{ ...borde, background: G.hueco }} />;
                const f = iso(d), pas = d < hoy, es = f === sel, esHoy = f === iso(hoy);
                const ts = TURNOS.map((t) => est(f, t)).filter((e) => e.hayWeb);
                const todoCerrado = ts.length > 0 && ts.every((e) => e.est === "ce");
                const mirar = ts.some((e) => e.est === "po" || e.est === "co");
                const extras = ts.flatMap((e) => e.extras);
                return (
                  <button key={f} type="button" disabled={pas} onClick={() => setSel(f)}
                    style={{ ...borde, ...fuente, minHeight: 104, textAlign: "left", padding: "7px 8px", cursor: pas ? "default" : "pointer", background: pas ? G.hueco : es ? "#f1f8f1" : "#fff",
                      boxShadow: es ? `inset 0 0 0 2px ${C.verde}` : "none", display: "flex", flexDirection: "column", gap: 3, color: G.tinta, border: "none", borderRadius: 0,
                      borderRightStyle: "solid", borderBottomStyle: "solid", borderRightWidth: 1, borderBottomWidth: 1, borderRightColor: G.linea, borderBottomColor: G.linea }}>
                    <span style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
                      <span style={{ fontSize: 14, fontWeight: 500, color: pas ? G.gris2 : G.tinta, ...(esHoy ? { background: C.verde, color: "#fff", borderRadius: "50%", width: 24, height: 24, display: "inline-flex", alignItems: "center", justifyContent: "center" } : {}) }}>{d.getDate()}</span>
                      {!pas && todoCerrado && <span style={{ fontSize: 10, letterSpacing: 1, textTransform: "uppercase", fontWeight: 500, background: C.ceBg, color: C.ce, borderRadius: 4, padding: "1px 6px" }}>cerrado</span>}
                      {!pas && !todoCerrado && mirar && <span style={{ fontSize: 10, letterSpacing: 1, textTransform: "uppercase", fontWeight: 500, background: C.poBg, color: C.po, borderRadius: 4, padding: "1px 6px" }}>mirar</span>}
                    </span>
                    {!pas && ts.map((e) => (
                      <span key={e.turno} style={{ display: "flex", justifyContent: "space-between", gap: 6, width: "100%", fontSize: 12.5, color: e.est === "ab" ? G.gris : colorEst[e.est], textDecoration: e.est === "ce" ? "line-through" : "none" }}>
                        <span>{nombreCorto[e.turno]}</span>
                        <span style={{ color: colorEst[e.est], fontWeight: e.est === "po" || e.est === "co" ? 500 : 400 }}>{libTxt(e)}</span>
                      </span>
                    ))}
                    {!pas && extras.map((h) => (
                      <span key={h} style={{ fontSize: 11.5, color: C.ex, background: C.exBg, borderRadius: 4, padding: "0 6px" }}>+ {h}</span>
                    ))}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <aside style={{ ...tarjeta, display: "grid", gap: 0, position: "sticky", top: 80 }}>
          <h3 style={{ fontFamily: "'Playfair Display', serif", fontSize: 22, fontWeight: 600, color: C.verdeOsc, margin: "0 0 6px" }}>
            {nombreDia(sel).charAt(0).toUpperCase() + nombreDia(sel).slice(1)}
          </h3>
          {!turnosSel.length && <p style={{ color: G.gris, margin: "6px 0 12px" }}>Este día la web no ofrece turnos.</p>}
          {turnosSel.map((e) => {
            const pct = Math.min(100, (e.ocupadas / tw.ajustes.mesasPorTurno) * 100);
            const pocas = e.libres <= tw.ajustes.avisoMesas;
            return (
              <div key={e.turno} style={{ display: "grid", gap: 8, padding: "14px 0", borderBottom: `1px solid ${G.linea}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 6 }}>
                  <span style={{ fontSize: 16, fontWeight: 500, color: G.tinta }}>{NOMBRE[e.turno]}</span>
                  <span style={{ fontSize: 14, color: colorEst[e.est], fontWeight: e.est === "ab" ? 400 : 500 }}>{libTxt(e)}</span>
                </div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {e.horas.map((h) => {
                    const esExtra = e.extras.includes(h);
                    return (
                      <span key={h} style={{ fontSize: 12, borderRadius: 4, padding: esExtra ? "1px 2px 1px 6px" : "1px 6px", display: "inline-flex", alignItems: "center",
                        border: `1px solid ${esExtra ? C.ex : G.linea}`, color: esExtra ? C.ex : G.gris, background: esExtra ? C.exBg : "#fff" }}>
                        {h}
                        {esExtra && <button type="button" disabled={ocupado} aria-label={`Quitar ${h}`} title="Quitar esta hora"
                          onClick={() => hacer(() => acc.quitarExtra(sel, e.turno, h, tw.docs[`${sel}_${e.turno}`]?.extras), "Hora quitada ✓")}
                          style={{ border: "none", background: "none", color: C.ex, cursor: "pointer", fontSize: 12, padding: "0 4px" }}>✕</button>}
                      </span>
                    );
                  })}
                </div>
                <div style={{ display: "grid", gap: 4 }}>
                  <div style={{ height: 6, borderRadius: 99, background: G.hueco, overflow: "hidden", border: `1px solid ${G.linea}` }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: pocas ? C.po : G.gris2 }} />
                  </div>
                  <span style={{ fontSize: 12.5, color: G.gris }}>{e.ocupadas} ocupadas · {e.libres} libres de {tw.ajustes.mesasPorTurno}</span>
                </div>
                <Seg valor={e.est} deshabilitado={ocupado} onElegir={(k) => hacer(() =>
                  k === "ab" ? acc.abierto(e) : k === "ce" ? acc.cerrar(e) : acc.pocas(e, sugerir(e).n),
                  k === "ce" ? "Cerrado en la web ✓" : "Guardado ✓")} />
                {(e.est === "po" || e.est === "co") && <Stepper valor={e.ofrece} min={0} max={MAX_OFRECER} libres={e.libres} sug={sugerir(e)} deshabilitado={ocupado} texto="Ofrecer en la web" onCambiar={(n) => hacer(() => acc.pocas(e, n))} />}
                {e.est === "co" && <span style={{ fontSize: 13, color: C.ce }}>Completo: ya no sale en la web. Puedes ofrecer más mesas con + si quieres.</span>}
                {e.est === "ab" && e.libres > 0 && pocas && <span style={{ fontSize: 12.5, color: C.po }}>Quedan pocas: la web las ofrece hasta llenarse.</span>}
              </div>
            );
          })}
          <div style={{ display: "grid", gap: 6, paddingTop: 14 }}>
            <span style={{ fontSize: 13, color: G.gris }}>Añadir una hora solo este día</span>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input type="time" step="900" value={horaExtra} onChange={(ev) => setHoraExtra(ev.target.value)} className="input-field" style={{ width: 120 }} aria-label="Hora para añadir" />
              <button type="button" disabled={ocupado || !horaExtra} onClick={() => {
                const t = getTurno(horaExtra);
                hacer(() => acc.anadirExtra(sel, t, horaExtra, tw.docs[`${sel}_${t}`]?.extras), `Hora ${horaExtra} añadida este día ✓`).then(() => setHoraExtra(""));
              }} style={{ ...fuente, border: `1px solid ${C.ex}`, color: C.ex, background: C.exBg, borderRadius: 8, padding: "9px 14px", fontWeight: 500, fontSize: 13, cursor: "pointer" }}>
                + Añadir
              </button>
            </div>
          </div>
        </aside>
      </div>
      {verAjustes && <Ajustes tw={tw} cerrar={() => setVerAjustes(false)} mostrarToast={mostrarToast} />}
      <style>{`@media (max-width: 900px){ .turnosweb-grid{ grid-template-columns: 1fr !important; } .turnosweb-grid aside{ position: static !important; } }`}</style>
    </div>
  );
}

// ── Ruedita ⚙: mesas por turno, cuándo avisar y Telegram ────────────────────
function Ajustes({ tw, cerrar, mostrarToast }) {
  const [v, setV] = useState({ ...tw.ajustes });
  const [guardando, setGuardando] = useState(false);
  const fila = { display: "grid", gap: 6, padding: "12px 0", borderBottom: `1px solid ${C.linea}` };
  const num = { width: 80, fontSize: 18, fontWeight: 600, padding: "6px 10px", border: `1.5px solid ${C.linea}`, borderRadius: 6, fontFamily: "'Jost', sans-serif" };
  const ayuda = { fontSize: 12, color: C.suave };
  const guardar = async () => {
    const m = Math.max(1, Math.min(40, Number(v.mesasPorTurno) || 16)), a = Math.max(1, Math.min(m, Number(v.avisoMesas) || 3));
    setGuardando(true);
    try { await tw.guardarAjustes({ mesasPorTurno: m, avisoMesas: a, telegram: !!v.telegram }); if (mostrarToast) mostrarToast("Configuración guardada ✓"); cerrar(); }
    catch (e) { if (mostrarToast) mostrarToast("No se pudo guardar. Prueba otra vez.", "error"); }
    setGuardando(false);
  };
  return (
    <div className="overlay" onClick={(ev) => { if (ev.target === ev.currentTarget) cerrar(); }}>
      <div className="modal" role="dialog" aria-label="Configurar" style={{ padding: 26, fontFamily: "'Jost', sans-serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ fontFamily: "'Playfair Display', serif", fontSize: 24, color: C.verdeOsc, margin: 0 }}>⚙ Configurar</h3>
          <button type="button" onClick={cerrar} aria-label="Cerrar" style={{ border: "none", background: "none", fontSize: 22, cursor: "pointer", color: C.suave }}>✕</button>
        </div>
        <div style={fila}>
          <b>Mesas por turno</b>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}><input type="number" min="1" max="40" value={v.mesasPorTurno} onChange={(e) => setV({ ...v, mesasPorTurno: e.target.value })} style={num} /> mesas</span>
          <span style={ayuda}>Las que se pueden reservar en cada turno (mediodía 1º, mediodía 2º y noche).</span>
        </div>
        <div style={fila}>
          <b>Avisarme cuando queden</b>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}><input type="number" min="1" max="40" value={v.avisoMesas} onChange={(e) => setV({ ...v, avisoMesas: e.target.value })} style={num} /> mesas libres o menos</span>
          <span style={ayuda}>A partir de ahí sale el aviso aquí y la web pone "últimas mesas".</span>
        </div>
        <div style={fila}>
          <label style={{ display: "flex", alignItems: "center", gap: 10, textTransform: "none", letterSpacing: 0, fontSize: 15, color: C.texto, margin: 0, cursor: "pointer" }}>
            <input type="checkbox" checked={!!v.telegram} onChange={(e) => setV({ ...v, telegram: e.target.checked })} style={{ width: 20, height: 20, accentColor: C.verde }} />
            Avisar también por Telegram
          </label>
        </div>
        <div style={{ ...fila, borderBottom: "none" }}>
          <b>Si nadie contesta el aviso</b>
          <span style={ayuda}>El turno sigue abierto en la web hasta llenarse.</span>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
          <button type="button" className="btn-outline" onClick={cerrar}>Cancelar</button>
          <button type="button" className="btn-gold" disabled={guardando} onClick={guardar}>{guardando ? "Guardando…" : "Guardar"}</button>
        </div>
      </div>
    </div>
  );
}

// ── Aviso: quedan pocas mesas en un turno y nadie ha decidido ───────────────
export function AvisoPocasMesas({ db, reservas, getTurno, mesasParaPax, tw, mostrarToast }) {
  const [descartados, setDescartados] = useState([]);
  const [n, setN] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const acc = useMemo(() => accionesTurnosWeb(db, tw), [db, tw]);

  const pendiente = useMemo(() => {
    if (!tw.horasWeb.length) return null;
    const ahora = new Date();
    const hoy = iso(ahora), horaAhora = `${pad(ahora.getHours())}:${pad(ahora.getMinutes())}`;
    for (let i = 0; i <= 60; i++) {
      const f = iso(new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() + i));
      for (const t of TURNOS) {
        if (f === hoy && horaAhora > FIN_TURNO[t]) continue;
        const id = `${f}_${t}`;
        if (descartados.includes(id)) continue;
        const e = estadoTurno({ fecha: f, turno: t, reservas, horasWeb: tw.horasWeb, cierres: tw.cierres, docs: tw.docs, getTurno, mesasParaPax, mesasPorTurno: tw.ajustes.mesasPorTurno });
        if (e.hayWeb && !e.decidido && e.est !== "ce" && e.libres > 0 && e.libres <= tw.ajustes.avisoMesas) return e;
      }
    }
    return null;
  }, [reservas, tw.horasWeb, tw.cierres, tw.docs, tw.ajustes, descartados]);

  useEffect(() => { setN(null); }, [pendiente && `${pendiente.fecha}_${pendiente.turno}`]);
  if (!pendiente) return null;
  const e = pendiente;
  const sug = sugerirMesas({ fecha: e.fecha, turno: e.turno, reservas, getTurno, mesasParaPax, libres: e.libres });
  const ofrecer = n ?? sug.n;
  const hacer = async (f, ok) => {
    setOcupado(true);
    try { await f(); if (mostrarToast) mostrarToast(ok); }
    catch (err) { if (mostrarToast) mostrarToast("No se pudo guardar. Prueba otra vez.", "error"); }
    setOcupado(false);
  };
  const boton = (color, bg) => ({ display: "flex", gap: 12, alignItems: "flex-start", textAlign: "left", width: "100%", boxSizing: "border-box", border: `2px solid ${C.linea}`, background: "#fff", borderRadius: 12, padding: "12px 14px", cursor: "pointer", fontFamily: "'Jost', sans-serif", color: C.texto });
  const ico = (color, bg) => ({ width: 30, height: 30, borderRadius: "50%", background: bg, color, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, flexShrink: 0 });

  return (
    <div className="overlay" style={{ zIndex: 120 }}>
      <div className="modal" role="dialog" aria-label="Quedan pocas mesas" style={{ borderTop: `6px solid ${C.po}`, padding: 26, display: "grid", gap: 14, fontFamily: "'Jost', sans-serif" }}>
        <span style={{ justifySelf: "start", background: C.poBg, color: C.po, borderRadius: 99, padding: "2px 10px", fontSize: 12, fontWeight: 700 }}>Aviso · {nombreDia(e.fecha)} · {NOMBRE[e.turno]}</span>
        <h3 style={{ fontFamily: "'Playfair Display', serif", fontSize: 24, color: C.texto, margin: 0 }}>Quedan pocas mesas</h3>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span style={{ fontSize: 34, fontWeight: 700, color: C.po, lineHeight: 1 }}>{e.libres}</span>
          <span>{e.libres === 1 ? "mesa libre" : "mesas libres"} de {tw.ajustes.mesasPorTurno}<br /><small style={{ color: C.suave }}>{e.ocupadas} ocupadas · web: {e.horas.join(", ")}</small></span>
        </div>
        <b>¿Qué hacemos con la web?</b>
        <div role="button" tabIndex={0} style={boton()} onClick={(ev) => { if (ev.target.closest("[data-paso]") || ocupado) return;
            hacer(() => ofrecer === e.libres ? acc.abierto(e) : acc.pocas(e, ofrecer), "La web sigue abierta ✓"); }}
          onKeyDown={(ev) => { if (ev.key === "Enter" && !ocupado) hacer(() => ofrecer === e.libres ? acc.abierto(e) : acc.pocas(e, ofrecer), "La web sigue abierta ✓"); }}>
          <span style={ico(C.po, C.poBg)}>⏳</span>
          <span><b style={{ display: "block" }}>Dejarla abierta con {ofrecer} {ofrecer === 1 ? "mesa" : "mesas"}</b>
            <small style={{ color: C.suave, display: "block" }}>La web solo ofrece esas mesas (grupos de hasta {maxPaxPorMesas(ofrecer)} personas) y se cierra sola al llenarse.</small>
            {(
              <span data-paso style={{ display: "inline-flex", alignItems: "center", gap: 6, marginTop: 6, color: C.po, fontWeight: 700, fontSize: 13 }}>
                Ofrecer
                <button type="button" disabled={ofrecer <= 1} onClick={() => setN(Math.max(1, ofrecer - 1))} style={{ width: 26, height: 26, borderRadius: "50%", border: `1.5px solid ${C.po}`, background: "#fff", color: C.po, cursor: "pointer" }} aria-label="Menos">−</button>
                <span style={{ minWidth: 16, textAlign: "center", fontSize: 16 }}>{ofrecer}</span>
                <button type="button" disabled={ofrecer >= MAX_OFRECER} onClick={() => setN(Math.min(MAX_OFRECER, ofrecer + 1))} style={{ width: 26, height: 26, borderRadius: "50%", border: `1.5px solid ${C.po}`, background: "#fff", color: C.po, cursor: "pointer" }} aria-label="Más">+</button>
                {ofrecer === 1 ? "mesa" : "mesas"}
              </span>
            )}
            <small data-paso style={{ display: "block", marginTop: 4, color: C.suave }}>Sugerencia: {sug.n} ({sug.porque}).</small>
            {ofrecer > e.libres && <small data-paso style={{ display: "block", color: C.ce, fontWeight: 600 }}>Son {ofrecer - e.libres} más de las que quedan libres: por si alguien cancela.</small>}
          </span>
        </div>
        <button type="button" disabled={ocupado} style={boton()} onClick={() => hacer(() => acc.cerrar(e), "Turno cerrado en la web ✓")}>
          <span style={ico(C.ce, C.ceBg)}>✕</span>
          <span><b style={{ display: "block" }}>Cerrar el turno en la web ya</b>
            <small style={{ color: C.suave }}>Las mesas que quedan, para teléfono o para quien llegue sin reserva.</small></span>
        </button>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <small style={{ color: C.suave }}>Si no contestas, sigue abierto hasta llenarse. Se puede cambiar en Cerrar reservas.</small>
          <button type="button" className="btn-outline" onClick={() => setDescartados((d) => [...d, `${e.fecha}_${e.turno}`])}>Más tarde</button>
        </div>
      </div>
    </div>
  );
}
