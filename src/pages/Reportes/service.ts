import { apiPost } from "../../services/api";
import { listProducts } from "../Productos/service";

// Para obtener productos para reportes (fallback local)
export async function fetchProductsForReport() {
  return listProducts();
}

// Primero intentamos obtener datos JSON para mostrar en tabla
export async function generateReport(prompt: string, options?: { format?: string }) {
  try {
    // Intentar primero con formato JSON
    const payload = { 
      prompt, 
      format: options?.format || 'json'  // Forzar formato JSON por defecto
    };
    
    const data = await apiPost('/api/reportes/dynamic_report/', payload);
    return data;
  } catch (err: any) {
    // Si falla la API estructurada, intentar endpoint de voz
    try {
      const data = await apiPost('/api/reportes/voice_report/', { prompt, format: 'json' });
      return data;
    } catch (voiceErr) {
      console.error("❌ Error al generar reporte:", err, voiceErr);
      throw err;
    }
  }
}

// Para exportar archivo cuando el usuario presiona exportar
export async function downloadReport(prompt: string, format: 'excel' | 'pdf' | 'csv') {
  const BASE = (import.meta.env.VITE_API_URL as string) || "";
  const token = localStorage.getItem("auth_token");
  
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  
  try {
    const res = await fetch(`${BASE}/api/reportes/dynamic_report/`, {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prompt, format }),
      cache: "no-store",
    });

    if (!res.ok) {
      throw new Error(`Error ${res.status}: ${res.statusText}`);
    }

    const blob = await res.blob();
    const disposition = res.headers.get("content-disposition") || "";
    let filename = `reporte_${Date.now()}.${format}`;
    
    const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(disposition);
    if (match) {
      filename = decodeURIComponent(match[1] || match[2]);
    }
    
    return { file: blob, filename };
  } catch (err) {
    console.error("❌ Error al descargar reporte:", err);
    throw err;
  }
}
