import { useEffect, useState, useRef } from "react";
import { fetchProductsForReport, generateReport, downloadReport } from "./service";
import { listCategories } from "../Categorias/service";
import "../../Styles/modulos.css";
import "../../Styles/inventory.css";
import { jsPDF } from "jspdf";
import * as XLSX from "xlsx";

type Product = any;

function computeStock(p: Product) {
  if (Array.isArray(p?.variants) && p.variants.length > 0) return p.variants.reduce((s: number, v: any) => s + (Number(v.stock ?? 0) || 0), 0);
  return Number(p.stock ?? 0) || 0;
}

function getMinStock(p: Product) {
  const keys = ["min_stock", "minStock", "minimo_stock", "min"];
  for (const k of keys) {
    if (k in p) {
      const n = Number((p as any)[k]);
      if (!Number.isNaN(n)) return n;
    }
  }
  return null;
}

export default function ReportesPage() {
  const [loading, setLoading] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [columns, setColumns] = useState<Array<{ key: string; label: string; align?: "left" | "right" }>>([]);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<any>(null);

  // initial load is done on demand when generating reports

  // Speech recognition setup (Web Speech API)
  useEffect(() => {
    const win: any = window as any;
    const SpeechRecognition = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRecognition) return undefined;
    const rec = new SpeechRecognition();
    rec.lang = "es-ES";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev: any) => {
      const t = ev.results[0][0].transcript;
      setPrompt((p) => (p ? p + " " + t : t));
      setListening(false);
    };
    rec.onend = () => setListening(false);
    rec.onerror = (e: any) => {
      console.error("Speech recognition error", e);
      setListening(false);
    };
    recognitionRef.current = rec;
    return () => {
      try { rec.stop(); } catch {};
    };
  }, []);

  const startStopListening = () => {
    const rec = recognitionRef.current;
    if (!rec) return alert("Tu navegador no soporta reconocimiento de voz.");
    if (listening) {
      rec.stop();
      setListening(false);
    } else {
      try { rec.start(); setListening(true); } catch (e) { console.error(e); }
    }
  };

  async function generateResultsFromPrompt(text: string) {
    const term = text.trim().toLowerCase();
    if (!term) {
      // default: show all products
      const data = await fetchProductsForReport();
      const itemsData = Array.isArray(data) ? data : [];
      setResults(itemsData);
      setColumns(inferColumnsFromItems(itemsData, ["id", "name", "description", "base_price", "categoria__nombre", "active"]));
      return;
    }

    console.log("🔍 Procesando consulta:", term);

    // Heurística: si el prompt menciona 'categoria', obtener categorías
    if (term.includes("categoria") || term.includes("categoría")) {
      try {
        const cats = await listCategories();
        const arr = Array.isArray(cats) ? cats : [];
        setResults(arr);
        setColumns(inferColumnsFromItems(arr, ["id", "name", "description"]));
        return;
      } catch (err) {
        console.warn("No se pudieron cargar categorías, fallback a productos", err);
      }
    }

    // Obtener productos para filtrar
    const data = await fetchProductsForReport();
    const itemsData = Array.isArray(data) ? data : [];
    
    // Analizar filtros específicos
    let filtered = itemsData.filter((p: any) => {
      const name = (p.name ?? p.nombre ?? "").toString().toLowerCase();
      const cat = (p.categoria__nombre ?? p.categoria?.nombre ?? p.categoria ?? "").toString().toLowerCase();
      const desc = (p.description ?? p.descripcion ?? "").toString().toLowerCase();
      const price = Number(p.base_price ?? p.precio ?? 0);
      const stock = computeStock(p);
      const min = getMinStock(p) ?? 5;
      
      // Filtros específicos de precio
      if (term.match(/precio\s+(igual\s+(a|=)|es|=)\s*(\d+)/)) {
        const matches = term.match(/precio\s+(igual\s+(a|=)|es|=)\s*(\d+)/);
        const targetPrice = Number(matches?.[3]);
        console.log(`🔍 Filtro precio igual a ${targetPrice}, producto precio: ${price}`);
        return price === targetPrice;
      }
      
      if (term.match(/precio\s+(mayor|>)\s*(que\s*|a\s*)?(\d+)/)) {
        const matches = term.match(/precio\s+(mayor|>)\s*(que\s*|a\s*)?(\d+)/);
        const targetPrice = Number(matches?.[3]);
        console.log(`🔍 Filtro precio mayor a ${targetPrice}, producto precio: ${price}`);
        return price > targetPrice;
      }
      
      if (term.match(/precio\s+(menor|<)\s*(que\s*|a\s*)?(\d+)/)) {
        const matches = term.match(/precio\s+(menor|<)\s*(que\s*|a\s*)?(\d+)/);
        const targetPrice = Number(matches?.[3]);
        console.log(`🔍 Filtro precio menor a ${targetPrice}, producto precio: ${price}`);
        return price < targetPrice;
      }
      
      if (term.match(/precio\s+(entre|from)\s*(\d+)\s*(y|to|-|and)\s*(\d+)/)) {
        const matches = term.match(/precio\s+(entre|from)\s*(\d+)\s*(y|to|-|and)\s*(\d+)/);
        const minPrice = Number(matches?.[2]);
        const maxPrice = Number(matches?.[4]);
        console.log(`🔍 Filtro precio entre ${minPrice} y ${maxPrice}, producto precio: ${price}`);
        return price >= minPrice && price <= maxPrice;
      }

      // Filtros de stock
      if (term.includes("agotado") && stock === 0) {
        console.log(`🔍 Filtro agotado, producto stock: ${stock}`);
        return true;
      }
      
      if (term.includes("bajo") && term.includes("stock") && stock > 0 && stock <= min) {
        console.log(`🔍 Filtro bajo stock, producto stock: ${stock}, min: ${min}`);
        return true;
      }
      
      // Filtros de texto (nombre, categoría, descripción)
      if (name.includes(term) || cat.includes(term) || desc.includes(term)) {
        console.log(`🔍 Filtro texto encontrado en: ${name.includes(term) ? 'nombre' : ''} ${cat.includes(term) ? 'categoria' : ''} ${desc.includes(term) ? 'descripcion' : ''}`);
        return true;
      }
      
      return false;
    });
    
    console.log(`🔍 Resultados filtrados: ${filtered.length} de ${itemsData.length}`);
    
    setResults(filtered);
    setColumns(inferColumnsFromItems(filtered.length ? filtered : itemsData, ["id", "name", "description", "base_price", "categoria__nombre", "active"]));
  }

  function inferColumnsFromItems(itemsArr: any[], preferred: string[]) {
    const keys = new Set<string>();
    for (const it of itemsArr) {
      if (it && typeof it === "object") {
        Object.keys(it).forEach((k) => keys.add(k));
      }
    }
    // build columns array ordering preferred keys first if present
    const cols: Array<{ key: string; label: string; align?: "left" | "right" }> = [];
    for (const p of preferred) {
      if (keys.has(p)) {
        cols.push({ key: p, label: humanize(p), align: typeof (itemsArr[0]?.[p]) === "number" ? "right" : "left" });
        keys.delete(p);
      }
    }
    // add remaining keys
    for (const k of Array.from(keys)) {
      cols.push({ key: k, label: humanize(k), align: "left" });
    }
    return cols;
  }

  function humanize(key: string) {
    // Mapeo específico para campos conocidos
    const fieldMap: Record<string, string> = {
      "id": "ID",
      "name": "Nombre", 
      "description": "Descripción",
      "base_price": "Precio Base",
      "categoria__nombre": "Categoría",
      "active": "Activo",
      "created_at": "Fecha Creación",
      "updated_at": "Fecha Actualización",
      "nombre": "Nombre",
      "descripcion": "Descripción", 
      "precio": "Precio",
      "categoria": "Categoría",
      "stock": "Stock",
      "min_stock": "Stock Mínimo"
    };
    
    if (fieldMap[key]) return fieldMap[key];
    
    return key
      .replace(/_/g, " ")
      .replace(/([A-Z])/g, " $1")
      .replace(/^./, (s) => s.toUpperCase())
      .trim();
  }

  const handleGenerate = async () => {
    setLoading(true);
    try {
      // Intentar obtener datos JSON del backend
      const resp = await generateReport(prompt, { format: "json" });
      
      if (resp && typeof resp === "object") {
        let items: any[] | null = null;
        if (Array.isArray(resp)) items = resp;
        else if (Array.isArray((resp as any).items)) items = (resp as any).items;
        else if (Array.isArray((resp as any).data)) items = (resp as any).data;
        else if (Array.isArray((resp as any).rows)) items = (resp as any).rows;
        else if ((resp as any).data && typeof (resp as any).data === "object") {
          const d = (resp as any).data;
          if (Array.isArray(d.items)) items = d.items;
          else if (Array.isArray(d.rows)) items = d.rows;
          else if (Array.isArray(d.results)) items = d.results;
          else {
            const keys = Object.keys(d);
            const arrKeys = keys.filter((k) => Array.isArray((d as any)[k]));
            if (arrKeys.length > 0) {
              const len = (d as any)[arrKeys[0]].length;
              const rows: any[] = [];
              for (let i = 0; i < len; i++) {
                const r: any = {};
                for (const k of keys) {
                  const val = (d as any)[k];
                  r[k] = Array.isArray(val) ? val[i] : val;
                }
                rows.push(r);
              }
              items = rows;
            } else {
              items = [d];
            }
          }
        }

        if (!items) {
          if (Array.isArray((resp as any).headers) && (resp as any).headers.length > 0) {
            const cols = (resp as any).headers.map((h: any) => (typeof h === "string" ? { key: h, label: humanize(h) } : { key: h.key ?? h.field ?? String(h), label: h.label ?? humanize(h.key ?? h.field ?? String(h)) }));
            setColumns(cols);
            setResults([]);
            setLoading(false);
            return;
          }
          await generateResultsFromPrompt(prompt);
          setLoading(false);
          return;
        }

        setResults(items);
        if (Array.isArray((resp as any).headers) && (resp as any).headers.length > 0) {
          const cols = (resp as any).headers.map((h: any) => {
            if (typeof h === "string") return { key: h, label: humanize(h), align: typeof items[0]?.[h] === "number" ? "right" : "left" };
            const key = h.key ?? h.field ?? h.name ?? String(h);
            const label = h.label ?? h.title ?? humanize(key);
            const align = h.align ?? (h.type === "number" ? "right" : (typeof items[0]?.[key] === "number" ? "right" : "left"));
            return { key, label, align };
          });
          setColumns(cols);
        } else {
          setColumns(inferColumnsFromItems(items, ["id", "name", "description", "base_price", "categoria__nombre", "active"]));
        }
      } else {
        await generateResultsFromPrompt(prompt);
      }
    } catch (err) {
      console.warn("Server report generation failed, falling back to client-side", err);
      await generateResultsFromPrompt(prompt);
    } finally {
      setLoading(false);
    }
  };

  const exportPDF = async () => {
    try {
      const { file, filename } = await downloadReport(prompt, 'pdf');
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Error exporting PDF:", err);
      // Fallback to client-side PDF generation
      const doc = new jsPDF({ orientation: "landscape" });
      doc.setFontSize(14);
      doc.text("Reporte - " + (prompt || "Reporte"), 14, 16);
      doc.setFontSize(11);
      let y = 24;
      const pageWidth = 280; // approx for landscape A4
      const colCount = Math.max(columns.length, 1);
      const colWidth = Math.floor(pageWidth / colCount) - 6;
      // headers
      columns.forEach((c, i) => {
        doc.text(String(c.label), 14 + i * (colWidth + 6), y);
      });
      y += 8;
      // rows
      for (const row of results) {
        if (y > 180) { doc.addPage(); y = 16; }
        columns.forEach((c, i) => {
          const val = formatCell(row?.[c.key]);
          doc.text(String(val ?? ""), 14 + i * (colWidth + 6), y);
        });
        y += 6;
      }
      doc.save(`reporte_${Date.now()}.pdf`);
    }
  };

  function formatCell(value: any): string {
    // Solo log si es undefined para no spam la consola
    if (value === undefined) {
      console.log(`🔧 formatCell input: undefined - esto es el problema!`);
    }
    
    if (value === null || value === undefined) {
      return "";
    }
    if (typeof value === "boolean") {
      return value ? "Sí" : "No";
    }
    if (typeof value === "number") {
      return Number.isFinite(value) ? value.toLocaleString() : String(value);
    }
    if (typeof value === "string") {
      // Formatear fechas si es una fecha ISO
      if (value.includes("T") && value.includes("Z")) {
        try {
          return new Date(value).toLocaleDateString();
        } catch {
          return value;
        }
      }
      return value;
    }
    if (Array.isArray(value)) {
      return value.map((v) => formatCell(v)).join(", ");
    }
    if (typeof value === "object") {
      if (value.nombre) {
        return String(value.nombre);
      }
      if (value.name) {
        return String(value.name);
      }
      // fallback: try to extract id or code
      if (value.id) {
        return String(value.id);
      }
      try { 
        return JSON.stringify(value);
      } catch { 
        return String(value);
      }
    }
    return String(value);
  }

  const exportExcel = async () => {
    try {
      const { file, filename } = await downloadReport(prompt, 'excel');
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Error exporting Excel:", err);
      // Fallback to client-side Excel generation
      const wsData = results.map((r) => {
        const obj: Record<string, any> = {};
        for (const c of columns) {
          obj[c.label] = formatCell(r[c.key]);
        }
        return obj;
      });
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(wsData);
      XLSX.utils.book_append_sheet(wb, ws, "Reporte");
      const wbout = XLSX.write(wb, { bookType: "xlsx", type: "array" });
      const blob = new Blob([wbout], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `reporte_${Date.now()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }
  };

  return (
    <section className="module-root">
      <header className="module-header">
        <h2>Reportes</h2>
        <div className="module-actions">
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <button className="btn-primary" onClick={handleGenerate}>Generar</button>
            <button className="btn-ghost" onClick={exportPDF}>Exportar PDF</button>
            <button className="btn-ghost" onClick={exportExcel}>Exportar Excel</button>
          </div>
        </div>
      </header>

      <div className="module-list compact">
        <div className="module-card">
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <button className="btn-action" onClick={startStopListening}>{listening ? 'Detener' : 'Grabar voz'}</button>
            <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe el reporte que quieres (ej: 'mostrar productos bajo stock' o 'categoria vestidos')" style={{ width: '100%', minHeight: 80 }} />
          </div>
        </div>

        <div className="module-card">
          <h3>Resultados ({results.length})</h3>
          
          
          
          
          {loading ? <p>Cargando…</p> : (
            <table className="inventory-table">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c.key} style={{ textAlign: c.align === "right" ? "right" : "left" }}>{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {results.map((row, i) => (
                  <tr key={i}>
                    {columns.map((c) => (
                      <td key={c.key} style={{ 
                        textAlign: c.align === "right" ? "right" : "left",
                        color: "#000",
                        backgroundColor: i % 2 === 0 ? "#fff" : "#f8f9fa",
                        padding: "8px",
                        border: "1px solid #ddd"
                      }}>
                        {formatCell(row[c.key]) || `[${c.key}: ${JSON.stringify(row[c.key])}]`}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </section>
  );
}
