// Imágenes para jsPDF: se cargan, se reducen y se comprimen UNA sola vez.
//
// Pasarle a doc.addImage() el <img> crudo hace que jsPDF lo vuelva a
// codificar en CADA llamada y meta una copia nueva al PDF cada vez (la misma
// ficha UDC se repite en cada periodo). Con muchas láminas eso traba la
// pestaña y genera PDFs enormes. Aquí la imagen se convierte a JPEG ya
// reducido y se usa `alias` para que jsPDF la incruste una sola vez.

export interface ImagenPdf {
  data: string;          // dataURL JPEG ya comprimido
  alias: string;         // clave para que jsPDF reutilice la misma imagen
  naturalWidth: number;
  naturalHeight: number;
}

export function cargarImagenPdf(url: string, maxPx = 1200, calidad = 0.8): Promise<ImagenPdf | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w0 = img.naturalWidth;
        const h0 = img.naturalHeight;
        if (!w0 || !h0) { resolve(null); return; }
        const escala = Math.min(1, maxPx / Math.max(w0, h0));
        const w = Math.max(1, Math.round(w0 * escala));
        const h = Math.max(1, Math.round(h0 * escala));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(null); return; }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ data: canvas.toDataURL('image/jpeg', calidad), alias: `pdfimg:${url}:${maxPx}`, naturalWidth: w0, naturalHeight: h0 });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// Deja que el navegador pinte (p. ej. el "Generando PDF…") antes de un trabajo pesado.
export const cederAlNavegador = () => new Promise<void>(r => setTimeout(r, 30));
