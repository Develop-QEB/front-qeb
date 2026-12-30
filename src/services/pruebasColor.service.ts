import { AxiosError } from 'axios';
import JSZip from 'jszip';
import api from '../lib/api';

// Extrae el `error` que devuelve el back en `{success:false, error:'...'}`
// cuando axios ya lanzó por status >=400. Cae al mensaje default si no lo hay.
function extractApiError(err: unknown, fallback: string): Error {
  if (err instanceof AxiosError) {
    const serverError = err.response?.data as { error?: string } | undefined;
    if (serverError?.error) return new Error(serverError.error);
  }
  if (err instanceof Error) return err;
  return new Error(fallback);
}

// Estatus posibles de una prueba de color. Feedback Jos 2026-09-25:
// nuevo flujo con revisión de arte previa + tarea de seguimiento.
//   revision_artes → arte_aprobado → enviada_proveedor → aprobada
//                                                      ↘ rechazada
//   revision_artes → rechazada
// 'solicitada' se mantiene como valor de compat para pruebas viejas.
export type EstatusPruebaColor =
  | 'solicitada'
  | 'revision_artes'
  | 'arte_aprobado'
  | 'enviada_proveedor'
  | 'aprobada'
  | 'rechazada';

// Jos 2026-10-23: expansion a dos flujos coexistentes en la misma tabla.
//   'prueba_color'       -> flujo original (default).
//   'revision_anticipada'-> arte revisado antes de pisada; al aprobar vincula
//                           a biblioteca de artes con etiqueta "RA vN".
export type TipoPrueba = 'prueba_color' | 'revision_anticipada';

export interface PruebaColor {
  id: number;
  propuesta_id: number;
  sc_id: number;
  campania_id: number | null;
  reserva_id: number | null;
  archivo: string;
  archivo_data: string | null;
  // Jos 2026-10-12: link externo opcional. Puede coexistir con archivo.
  enlace_externo: string | null;
  nombre_arte: string | null;
  // Jos 2026-12-17 (Asana 1216760439486661): formato opcional del arte y
  // archivo de referencia (solo se ve en revisión/seguimiento/corrección).
  formato?: string | null;
  referencia?: string | null;
  notas: string | null;
  estatus: EstatusPruebaColor;
  // Jos 2026-10-23: opcional porque los registros creados antes de la
  // migracion no tienen el campo. Si falta, trata como 'prueba_color'.
  tipo?: TipoPrueba | null;
  version: number;
  // Jos 2026-11-27: id de la tarea 'Revisión de artes' que agrupa esta
  // prueba. Pruebas creadas en el mismo batch comparten el id; el modal
  // colapsa las N en UNA sola card con N artes.
  tarea_revision_id: number | null;
  // Jos 2026-12-01 (Fase 3): id de la carpeta/clasificación por articulo
  // unico. Null para pruebas viejas (sin carpeta). El modal usa este campo
  // para agrupar artes por carpeta cuando la tarea es multi-carpeta.
  carpeta_id: number | null;
  created_by: number;
  created_by_nombre: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface CrearPruebaColorInput {
  propuesta_id: number;
  sc_id: number;
  archivo: string;
  archivo_data?: string | null;
  enlace_externo?: string | null;
  nombre_arte?: string | null;
  notas?: string | null;
  tipo?: TipoPrueba;
}

export interface ListarPruebaColorParams {
  propuesta_id?: number;
  campania_id?: number;
  sc_id?: number;
  tipo?: TipoPrueba;
}

// Tarea asociada a una prueba de color. Incluye Revisión de artes,
// Seguimiento Prueba de color, Impresión y Recepción (Jos 2026-11-12:
// se añaden Impresión y Recepción al drawer para gestionar el ciclo
// completo del arte desde la misma vista).
// Jos 2026-12-01 (Fase 3): carpeta/clasificación de pruebas por articulo unico.
// Las nuevas solicitudes crean una fila aqui por articulo seleccionado + N
// pruebas apuntando a ella. Retrocompat: pruebas viejas sin carpeta_id siguen
// funcionando como estaban.
export interface PruebaColorCarpeta {
  id: number;
  nombre_articulo: string;
  tipo: TipoPrueba;
  enlace_cliente: string | null;
  enlace_interno: string | null;
  solicitud_batch_id: string | null;
  tarea_revision_id: number | null;
  estatus: string;
  created_at: string;
  sc_ids: number[];
  pruebas: Array<{
    id: number;
    archivo: string;
    // Aylin/IMU 2026-12-15: prueba "enlace" (carpeta mandada solo con el
    // enlace del cliente) trae archivo vacío y el link aquí.
    enlace_externo?: string | null;
    nombre_arte: string | null;
    formato?: string | null;
    referencia?: string | null;
    estatus: string;
    version: number;
  }>;
}

export interface TareaAsociadaPruebaColor {
  id: number;
  tipo: string | null;
  // Jos 2026-11-12: num_impresiones aparece en tareas tipo 'Impresión' /
  // 'Recepción' (cantidad que se pidió al proveedor). Null en las demás.
  num_impresiones: number | null;
  titulo: string | null;
  descripcion: string | null;
  estatus: string | null;
  asignado: string | null;
  responsable: string | null;
  archivo: string | null;
  contenido: string | null;
  // JSON string con la resolucion: motivoRechazo | comentarioResolucion,
  // resueltaPor, resueltaPorId, resueltaAt. Se lee en el modal para
  // mostrar quien y por que atendio la tarea cuando ya no esta Pendiente.
  evidencia: string | null;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  // Jos 2026-11-27: la tarea Impresión/Recepción pertenece a una campaña
  // concreta; se usa para heredar al crear la tarea Recepción siguiente
  // cuando la prueba no tiene su propio campania_id sincronizado.
  campania_id?: number | null;
  id_responsable?: number | null;
  id_asignado?: string | null;
  // Jos 2026-12-07: ids_reservas trae los circuitos cubiertos por la tarea
  // (CSV). Se hereda al crear la Recepción desde una Impresión multi-arte.
  ids_reservas?: string | null;
}

export type AccionResolverTarea = 'aprobar' | 'rechazar' | 'finalizar';

export const pruebasColorService = {
  async listar(params: ListarPruebaColorParams): Promise<PruebaColor[]> {
    try {
      const query = new URLSearchParams();
      if (params.propuesta_id) query.set('propuesta_id', String(params.propuesta_id));
      if (params.campania_id) query.set('campania_id', String(params.campania_id));
      if (params.sc_id) query.set('sc_id', String(params.sc_id));
      if (params.tipo) query.set('tipo', params.tipo);
      const { data } = await api.get(`/pruebas-color?${query.toString()}`);
      if (!data.success) throw new Error(data.error || 'Error al listar pruebas de color');
      return data.data as PruebaColor[];
    } catch (err) {
      throw extractApiError(err, 'Error al listar pruebas de color');
    }
  },

  async crear(input: CrearPruebaColorInput): Promise<PruebaColor> {
    try {
      const { data } = await api.post('/pruebas-color', input);
      if (!data.success) throw new Error(data.error || 'Error al crear prueba de color');
      return data.data as PruebaColor;
    } catch (err) {
      throw extractApiError(err, 'Error al crear prueba de color');
    }
  },

  async actualizarEstatus(id: number, estatus: EstatusPruebaColor): Promise<PruebaColor> {
    try {
      const { data } = await api.patch(`/pruebas-color/${id}/estatus`, { estatus });
      if (!data.success) throw new Error(data.error || 'Error al actualizar estatus');
      return data.data as PruebaColor;
    } catch (err) {
      throw extractApiError(err, 'Error al actualizar estatus');
    }
  },

  async eliminar(id: number): Promise<void> {
    try {
      const { data } = await api.delete(`/pruebas-color/${id}`);
      if (!data.success) throw new Error(data.error || 'Error al eliminar prueba de color');
    } catch (err) {
      throw extractApiError(err, 'Error al eliminar prueba de color');
    }
  },

  // Lista las tareas asociadas a una prueba (Revisión / Seguimiento).
  // Feedback Jos 2026-10-02: se consumen desde la ventana del modal.
  async listarTareas(pruebaId: number): Promise<TareaAsociadaPruebaColor[]> {
    try {
      const { data } = await api.get(`/pruebas-color/${pruebaId}/tareas`);
      if (!data.success) throw new Error(data.error || 'Error al listar tareas asociadas');
      return data.data as TareaAsociadaPruebaColor[];
    } catch (err) {
      throw extractApiError(err, 'Error al listar tareas asociadas');
    }
  },

  // Resuelve una tarea asociada (aprobar / rechazar / finalizar) desde el modal.
  // Jos 2026-11-24: `pruebaIdObjetivo` se usa cuando la tarea agrupa N pruebas
  // y Diseño resuelve una a la vez; en individual queda undefined.
  async resolverTarea(
    pruebaId: number,
    tareaId: number,
    accion: AccionResolverTarea,
    comentario?: string,
    adjuntos?: { archivo_adjunto?: string | null; enlace_adjunto?: string | null; referencia_adjunto?: string | null },
    pruebaIdObjetivo?: number,
  ): Promise<void> {
    try {
      const { data } = await api.patch(`/pruebas-color/${pruebaId}/tareas/${tareaId}`, {
        accion,
        comentario,
        archivo_adjunto: adjuntos?.archivo_adjunto || null,
        enlace_adjunto: adjuntos?.enlace_adjunto || null,
        referencia_adjunto: adjuntos?.referencia_adjunto || null,
        prueba_id_objetivo: pruebaIdObjetivo || undefined,
      });
      if (!data.success) throw new Error(data.error || 'Error al resolver tarea');
    } catch (err) {
      throw extractApiError(err, 'Error al resolver tarea');
    }
  },

  // Jos 2026-11-24: crea N pruebas de un mismo "lote" (varios artes para 1
  // o más circuitos) en una sola operación. El back genera UNA tarea de
  // Revisión por cada circuito que agrupa todos sus artes.
  async crearBatch(input: {
    propuesta_id: number;
    tipo?: TipoPrueba;
    artes: Array<{
      sc_id: number;
      archivo: string;
      archivo_data?: string | null;
      enlace_externo?: string | null;
      nombre_arte: string;
      notas?: string | null;
    }>;
  }): Promise<Array<{ scId: number; pruebas: Array<{ id: number }>; tareaId: number | null }>> {
    try {
      const { data } = await api.post(`/pruebas-color/batch`, input);
      if (!data.success) throw new Error(data.error || 'Error al crear batch de pruebas');
      return data.data;
    } catch (err) {
      throw extractApiError(err, 'Error al crear batch de pruebas');
    }
  },

  // Jos 2026-12-01 (Fase 3 carpetas): crea una solicitud con N "carpetas"
  // (una por articulo unico), cada una con sus circuitos + artes + enlace
  // cliente. El back crea UNA tarea de revision multi-carpeta que agrupa
  // todo (vs el batch viejo que creaba una tarea por circuito).
  async crearSolicitudCarpetas(input: {
    propuesta_id: number;
    tipo?: TipoPrueba;
    notas?: string | null;
    carpetas: Array<{
      nombre_articulo: string;
      sc_ids: number[];
      enlace_cliente?: string | null;
      artes: Array<{
        archivo: string;
        archivo_data?: string | null;
        nombre_arte: string;
        formato?: string | null;
        referencia?: string | null;
      }>;
    }>;
  }): Promise<{
    solicitud_batch_id: string;
    tarea_revision_id: number | null;
    carpetas: Array<{ id: number; nombre_articulo: string; sc_ids: number[]; pruebas_ids: number[] }>;
  }> {
    try {
      const { data } = await api.post(`/pruebas-color/solicitud-carpetas`, input);
      if (!data.success) throw new Error(data.error || 'Error al crear solicitud');
      return data.data;
    } catch (err) {
      throw extractApiError(err, 'Error al crear solicitud');
    }
  },

  async listarCarpetas(params: { propuesta_id: number; tipo?: TipoPrueba }): Promise<PruebaColorCarpeta[]> {
    try {
      const { data } = await api.get(`/pruebas-color/carpetas`, { params });
      if (!data.success) throw new Error(data.error || 'Error al listar carpetas');
      return data.data as PruebaColorCarpeta[];
    } catch (err) {
      throw extractApiError(err, 'Error al listar carpetas');
    }
  },

  async listarCarpetasDeTarea(tareaId: number): Promise<PruebaColorCarpeta[]> {
    try {
      const { data } = await api.get(`/pruebas-color/carpetas/por-tarea/${tareaId}`);
      if (!data.success) throw new Error(data.error || 'Error al listar carpetas de la tarea');
      return data.data as PruebaColorCarpeta[];
    } catch (err) {
      throw extractApiError(err, 'Error al listar carpetas de la tarea');
    }
  },

  // Jos 2026-12-17 (Asana 1216760439486661): Diseño agrega un arte a la carpeta
  // desde la tarea de Revisión; queda pendiente dentro de la misma tarea.
  async agregarArteCarpeta(carpetaId: number, payload: { archivo: string; archivo_data?: string | null; enlace_externo?: string | null; nombre_arte: string; formato?: string | null; referencia?: string | null }): Promise<{ id: number; version: number; tarea_revision_id: number | null }> {
    try {
      const { data } = await api.post(`/pruebas-color/carpetas/${carpetaId}/artes`, payload);
      if (!data.success) throw new Error(data.error || 'Error al agregar el arte');
      return data.data;
    } catch (err) {
      throw extractApiError(err, 'Error al agregar el arte');
    }
  },

  // Jos 2026-12-17: editar un arte pendiente (nombre, formato, enlace,
  // referencia y/o reemplazar archivo) sin cambiar versión ni estatus.
  async editarArte(pruebaId: number, payload: { nombre_arte?: string; formato?: string | null; enlace_externo?: string | null; referencia?: string | null; archivo?: string; archivo_data?: string | null }): Promise<PruebaColor> {
    try {
      const { data } = await api.patch(`/pruebas-color/${pruebaId}`, payload);
      if (!data.success) throw new Error(data.error || 'Error al editar el arte');
      return data.data as PruebaColor;
    } catch (err) {
      throw extractApiError(err, 'Error al editar el arte');
    }
  },

  async actualizarEnlaceClienteCarpeta(carpetaId: number, enlace_cliente: string | null): Promise<{ id: number; enlace_cliente: string | null }> {
    try {
      const { data } = await api.patch(`/pruebas-color/carpetas/${carpetaId}/enlace-cliente`, { enlace_cliente });
      if (!data.success) throw new Error(data.error || 'Error al actualizar enlace cliente');
      return data.data;
    } catch (err) {
      throw extractApiError(err, 'Error al actualizar enlace cliente');
    }
  },

  async actualizarEnlaceInternoCarpeta(carpetaId: number, enlace_interno: string | null): Promise<{ id: number; enlace_interno: string | null }> {
    try {
      const { data } = await api.patch(`/pruebas-color/carpetas/${carpetaId}/enlace-interno`, { enlace_interno });
      if (!data.success) throw new Error(data.error || 'Error al actualizar enlace interno');
      return data.data;
    } catch (err) {
      throw extractApiError(err, 'Error al actualizar enlace interno');
    }
  },

  // Reenviar una prueba rechazada — edita en sitio sobre la misma prueba
  // (archivo, nombre_arte, notas) y la vuelve a 'revision_artes'. Jos
  // 2026-10-12. El back crea nueva tarea de Revisión para los reviewers.
  async reenviar(pruebaId: number, payload: { archivo: string; archivo_data?: string | null; enlace_externo?: string | null; nombre_arte?: string; formato?: string | null; notas?: string; nota_correccion?: string }): Promise<PruebaColor> {
    try {
      const { data } = await api.post(`/pruebas-color/${pruebaId}/reenviar`, payload);
      if (!data.success) throw new Error(data.error || 'Error al reenviar prueba');
      return data.data as PruebaColor;
    } catch (err) {
      throw extractApiError(err, 'Error al reenviar prueba');
    }
  },

  // Jos 2026-11-27: reenvío EN LOTE — N pruebas rechazadas del mismo batch
  // generan UNA sola tarea Revisión de artes agrupada para Diseño.
  async reenviarBatch(payload: {
    pruebas: Array<{
      pruebaId: number;
      archivo: string;
      archivo_data?: string | null;
      enlace_externo?: string | null;
      nombre_arte?: string;
      notas?: string;
      // Jos 2026-12-15: nota de la corrección para Diseño (opcional).
      nota_correccion?: string;
    }>;
  }): Promise<{ pruebas: PruebaColor[]; tareaId: number | null }> {
    try {
      const { data } = await api.post(`/pruebas-color/batch/reenviar`, payload);
      if (!data.success) throw new Error(data.error || 'Error al reenviar pruebas en lote');
      return data.data;
    } catch (err) {
      throw extractApiError(err, 'Error al reenviar pruebas en lote');
    }
  },

  // Jos 2026-11-30: descargar SOLO los artes aprobados de una prueba.
  // Criterio de "aprobado":
  //   - El arte principal (prueba.archivo) solo si la prueba está en estado
  //     aprobado / arte_aprobado / aprobada / enviada_proveedor.
  //   - De cada tarea asociada, solo el adjunto cuyo contexto sea una
  //     aprobación: evidencia con resolucion/estado 'aprobado' o 'arte_aprobado',
  //     o la tarea misma en estatus terminal positivo. Se EXCLUYEN rechazos,
  //     correcciones y adjuntos de motivos de rechazo.
  // Ajuste anterior Jos 2026-11-24 — bajaba TODO el historial (aprobados +
  // rechazos + correcciones). El feedback 2026-11-30 pidió separar.
  // Fetch via /uploads/proxy-image para bypass de CORS.
  async descargarArtesZip(prueba: PruebaColor, tareas: TareaAsociadaPruebaColor[]): Promise<void> {
    const zip = new JSZip();
    const items: Array<{ url: string; nameInZip: string }> = [];
    const usados = new Set<string>();
    const normalize = (s: string | null | undefined) => (s || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');

    const extFromUrl = (url: string): string => {
      try {
        const path = url.split('?')[0];
        const last = decodeURIComponent(path.split('/').pop() || '');
        const m = last.match(/\.([a-z0-9]+)$/i);
        return m ? m[1].toLowerCase() : 'bin';
      } catch { return 'bin'; }
    };
    const filenameFromUrl = (url: string): string => {
      try {
        const path = url.split('?')[0];
        const last = decodeURIComponent(path.split('/').pop() || '');
        return last.replace(/^\d{10,}-[a-z0-9]+-/i, '') || last;
      } catch { return ''; }
    };
    const addItem = (url: string | null | undefined, prefix: string) => {
      if (!url) return;
      const clean = url.trim();
      if (!clean) return;
      if (usados.has(clean)) return;
      usados.add(clean);
      const original = filenameFromUrl(clean);
      const ext = extFromUrl(clean);
      const base = original ? original.replace(/\.[a-z0-9]+$/i, '') : `arte-${items.length + 1}`;
      items.push({ url: clean, nameInZip: `${normalize(prefix)}__${normalize(base)}.${ext}` });
    };

    const ESTATUS_APROBADOS: string[] = ['arte_aprobado', 'aprobada', 'enviada_proveedor'];
    const pruebaAprobada = ESTATUS_APROBADOS.includes((prueba.estatus || '').toLowerCase());
    if (pruebaAprobada) {
      addItem(prueba.archivo, `v${prueba.version}_arte-aprobado`);
    }

    for (const t of tareas) {
      const tipoNorm = normalize(t.tipo || 'tarea');
      // Adjunto principal de la tarea: solo si la tarea es de un flujo
      // post-aprobación (Seguimiento / Impresión / Recepción). Las tareas
      // de Revisión / Corrección contienen el arte EN REVISIÓN, no el
      // aprobado — fuera del scope de este botón.
      const tipoLower = (t.tipo || '').toLowerCase();
      const esPostAprobacion = ['seguimiento prueba de color', 'impresión', 'impresion', 'recepción', 'recepcion'].includes(tipoLower);
      if (esPostAprobacion) {
        addItem(t.archivo, `tarea-${t.id}_${tipoNorm}`);
      }
      if (t.evidencia) {
        try {
          const obj = JSON.parse(t.evidencia);
          // Solo incluir el archivo_adjunto de la resolución cuando esa
          // resolución fue APROBAR (no rechazar). El back guarda el estado
          // como 'estado' o 'resolucion' en la evidencia.
          const estadoResolucion = String(obj?.estado || obj?.resolucion || obj?.accion || '').toLowerCase();
          const esAprobada = estadoResolucion === 'aprobado' || estadoResolucion === 'aprobada' || estadoResolucion === 'arte_aprobado' || estadoResolucion === 'aprobar';
          if (esAprobada) {
            const archivoAdjunto = typeof obj?.archivo_adjunto === 'string' ? obj.archivo_adjunto : null;
            addItem(archivoAdjunto, `tarea-${t.id}_${tipoNorm}_aprobacion`);
          }
        } catch { /* evidencia no es JSON parseable, se ignora */ }
      }
    }

    if (items.length === 0) {
      throw new Error('Esta prueba aún no tiene artes aprobados para descargar.');
    }

    const fetchOne = async (item: { url: string; nameInZip: string }) => {
      try {
        const res = await api.get('/uploads/proxy-image', {
          params: { url: item.url },
          responseType: 'arraybuffer',
        });
        zip.file(item.nameInZip, res.data as ArrayBuffer);
      } catch {
        // Si falla un arte individual, lo marcamos con un .txt dentro del zip
        // para que el usuario sepa que no se pudo bajar en lugar de fallar todo.
        zip.file(`${item.nameInZip}.ERROR.txt`, `No se pudo descargar: ${item.url}`);
      }
    };
    await Promise.all(items.map(fetchOne));

    const blob = await zip.generateAsync({ type: 'blob' });
    const nombre = normalize(prueba.nombre_arte || `prueba-${prueba.id}`);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `artes-aprobados_${nombre}_v${prueba.version}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  // Jos 2026-12-01 (Fase 7): descarga ZIP de los artes de UNA carpeta —
  // por cada arte, baja el archivo tal cual. Usada desde los modales de
  // Revisión/Corrección/Seguimiento/Impresión/Recepción cuando la tarea
  // viene del modelo multi-carpeta. NO filtra por estatus (baja aprobados
  // + pendientes + rechazados por igual, es un ZIP de referencia).
  async descargarArtesDeCarpeta(
    nombreCarpeta: string,
    artes: Array<{ id?: number; archivo: string; nombre_arte: string | null; version?: number | null }>,
  ): Promise<void> {
    const zip = new JSZip();
    const normalize = (s: string | null | undefined) => (s || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    const extFromUrl = (url: string): string => {
      try {
        const path = url.split('?')[0];
        const last = decodeURIComponent(path.split('/').pop() || '');
        const m = last.match(/\.([a-z0-9]+)$/i);
        return m ? m[1].toLowerCase() : 'bin';
      } catch { return 'bin'; }
    };
    const items: Array<{ url: string; nameInZip: string }> = [];
    const usados = new Set<string>();
    for (const a of artes) {
      const url = (a.archivo || '').trim();
      if (!url || usados.has(url)) continue;
      usados.add(url);
      const base = normalize(a.nombre_arte || `arte-${a.id ?? items.length + 1}`);
      const ver = a.version ? `_v${a.version}` : '';
      items.push({ url, nameInZip: `${base}${ver}.${extFromUrl(url)}` });
    }
    if (items.length === 0) {
      throw new Error('La carpeta no tiene artes para descargar');
    }
    await Promise.all(items.map(async item => {
      try {
        const res = await api.get('/uploads/proxy-image', { params: { url: item.url }, responseType: 'arraybuffer' });
        zip.file(item.nameInZip, res.data as ArrayBuffer);
      } catch {
        zip.file(`${item.nameInZip}.ERROR.txt`, `No se pudo descargar: ${item.url}`);
      }
    }));
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `carpeta_${normalize(nombreCarpeta) || 'articulo'}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  // Jos 2026-12-01 (Fase 7): descarga ZIP con TODAS las carpetas de una
  // solicitud multi-carpeta. Dentro del ZIP, cada carpeta queda en su
  // propia subcarpeta (nombre_articulo) con sus artes dentro. Usado desde
  // el modal de atención de la Revisión cuando es multi-carpeta.
  async descargarArtesDeTodasCarpetas(
    carpetas: Array<{ nombre_articulo: string; pruebas: Array<{ id: number; archivo: string; nombre_arte: string | null; version: number }> }>,
    nombreZip: string,
  ): Promise<void> {
    const zip = new JSZip();
    const normalize = (s: string | null | undefined) => (s || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    const extFromUrl = (url: string): string => {
      try {
        const path = url.split('?')[0];
        const last = decodeURIComponent(path.split('/').pop() || '');
        const m = last.match(/\.([a-z0-9]+)$/i);
        return m ? m[1].toLowerCase() : 'bin';
      } catch { return 'bin'; }
    };
    const items: Array<{ url: string; path: string }> = [];
    const usados = new Set<string>();
    for (const c of carpetas) {
      const sub = normalize(c.nombre_articulo) || 'sin-articulo';
      for (const p of c.pruebas) {
        const url = (p.archivo || '').trim();
        if (!url || usados.has(url)) continue;
        usados.add(url);
        const base = normalize(p.nombre_arte || `arte-${p.id}`);
        const ver = p.version ? `_v${p.version}` : '';
        items.push({ url, path: `${sub}/${base}${ver}.${extFromUrl(url)}` });
      }
    }
    if (items.length === 0) {
      throw new Error('No hay artes en las carpetas para descargar');
    }
    await Promise.all(items.map(async item => {
      try {
        const res = await api.get('/uploads/proxy-image', { params: { url: item.url }, responseType: 'arraybuffer' });
        zip.file(item.path, res.data as ArrayBuffer);
      } catch {
        zip.file(`${item.path}.ERROR.txt`, `No se pudo descargar: ${item.url}`);
      }
    }));
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${normalize(nombreZip) || 'solicitud'}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  // Jos 2026-11-30: ZIP masivo acotado a UNA tarea específica. Incluye
  // únicamente los artes que esa tarea maneja — si la tarea es batch
  // (contenido.pruebaColorIds tiene N) junta los archivos de las N pruebas;
  // si es individual (contenido.pruebaColorId) baja solo ese + su adjunto de
  // resolución si existe. NO cruza fronteras entre tareas.
  async descargarArtesDeTarea(
    tarea: TareaAsociadaPruebaColor,
    pruebasReferencia: Array<{ id: number; archivo: string | null; nombre_arte: string | null; version: number }>,
  ): Promise<void> {
    const zip = new JSZip();
    const items: Array<{ url: string; nameInZip: string }> = [];
    const usados = new Set<string>();
    const normalize = (s: string | null | undefined) => (s || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    const extFromUrl = (url: string): string => {
      try {
        const path = url.split('?')[0];
        const last = decodeURIComponent(path.split('/').pop() || '');
        const m = last.match(/\.([a-z0-9]+)$/i);
        return m ? m[1].toLowerCase() : 'bin';
      } catch { return 'bin'; }
    };
    const filenameFromUrl = (url: string): string => {
      try {
        const path = url.split('?')[0];
        const last = decodeURIComponent(path.split('/').pop() || '');
        return last.replace(/^\d{10,}-[a-z0-9]+-/i, '') || last;
      } catch { return ''; }
    };
    const addItem = (url: string | null | undefined, prefix: string) => {
      if (!url) return;
      const clean = url.trim();
      if (!clean || usados.has(clean)) return;
      usados.add(clean);
      const original = filenameFromUrl(clean);
      const ext = extFromUrl(clean);
      const base = original ? original.replace(/\.[a-z0-9]+$/i, '') : `arte-${items.length + 1}`;
      items.push({ url: clean, nameInZip: `${normalize(prefix)}__${normalize(base)}.${ext}` });
    };

    // Resolver qué pruebas abarca la tarea desde su `contenido` JSON.
    let pruebaIds: number[] = [];
    try {
      if (tarea.contenido) {
        const c = JSON.parse(tarea.contenido);
        if (Array.isArray(c.pruebaColorIds) && c.pruebaColorIds.length > 0) {
          pruebaIds = c.pruebaColorIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n));
        } else if (Number.isFinite(Number(c.pruebaColorId))) {
          pruebaIds = [Number(c.pruebaColorId)];
        }
      }
    } catch { /* contenido no es JSON parseable */ }

    for (const pid of pruebaIds) {
      const p = pruebasReferencia.find(x => x.id === pid);
      if (!p) continue;
      addItem(p.archivo, `v${p.version}_${normalize(p.nombre_arte || `prueba-${p.id}`)}`);
    }

    // El archivo propio de la tarea (ej: arte corregido que subió el asesor,
    // guía PDF de Impresión/Recepción) se incluye si existe.
    if (tarea.archivo) addItem(tarea.archivo, `tarea-${tarea.id}_${normalize(tarea.tipo || 'tarea')}`);

    // Evidencia: solo adjuntos de APROBACIÓN. Rechazos quedan fuera.
    if (tarea.evidencia) {
      try {
        const obj = JSON.parse(tarea.evidencia);
        const estadoResolucion = String(obj?.estado || obj?.resolucion || obj?.accion || '').toLowerCase();
        const esAprobada = ['aprobado', 'aprobada', 'arte_aprobado', 'aprobar'].includes(estadoResolucion);
        if (esAprobada && typeof obj?.archivo_adjunto === 'string') {
          addItem(obj.archivo_adjunto, `tarea-${tarea.id}_aprobacion`);
        }
      } catch { /* ignore */ }
    }

    if (items.length === 0) {
      throw new Error('Esta tarea no tiene artes para descargar.');
    }

    const fetchOne = async (item: { url: string; nameInZip: string }) => {
      try {
        const res = await api.get('/uploads/proxy-image', {
          params: { url: item.url },
          responseType: 'arraybuffer',
        });
        zip.file(item.nameInZip, res.data as ArrayBuffer);
      } catch {
        zip.file(`${item.nameInZip}.ERROR.txt`, `No se pudo descargar: ${item.url}`);
      }
    };
    await Promise.all(items.map(fetchOne));

    const blob = await zip.generateAsync({ type: 'blob' });
    const nombre = normalize(tarea.titulo || tarea.tipo || `tarea-${tarea.id}`);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `artes_${nombre}_tarea-${tarea.id}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },
};

// Etiquetas legibles para el UI.
// Jos 2026-11-30: homologar label del estatus del arte en los 3 flujos de
// revisión de artes — en Gestor de Artes los artes dicen "Aprobado"/"Rechazado"
// (masculino singular), así que PC y RA deben leer igual para que el analista
// no vea "Arte aprobado" / "Aprobada" / "Rechazada" como tres cosas distintas.
export const ESTATUS_LABEL: Record<EstatusPruebaColor, string> = {
  solicitada: 'Revisión de artes',
  revision_artes: 'Revisión de artes',
  arte_aprobado: 'Aprobado',
  enviada_proveedor: 'Enviada al proveedor',
  aprobada: 'Aprobado',
  rechazada: 'Rechazado',
};

// Transiciones validas por estatus actual (mismo criterio que el back).
// solicitada se conserva como sinonimo de revision_artes (datos viejos).
// La transicion a 'aprobada' desde arte_aprobado/enviada_proveedor la
// hace normalmente el analista al finalizar la tarea Seguimiento.
export const TRANSICIONES: Record<EstatusPruebaColor, EstatusPruebaColor[]> = {
  solicitada: ['arte_aprobado', 'enviada_proveedor', 'aprobada', 'rechazada'],
  revision_artes: ['arte_aprobado', 'rechazada'],
  arte_aprobado: ['enviada_proveedor', 'aprobada', 'rechazada'],
  enviada_proveedor: ['aprobada', 'rechazada'],
  aprobada: [],
  rechazada: [],
};

// Roles con permiso para crear / cambiar estatus de una prueba de color.
// Debe estar sincronizado con ROLES_PRUEBA_COLOR del back
// (services/pruebasColor.service.ts).
const ROLES_PRUEBA_COLOR = new Set<string>([
  'Coordinador de Diseño',
  'Coordinador de Diseno',
  'Diseñador',
  'Diseñadores',
  'Encargado de Producción',
  'Coordinador de Producción',
  'Producción',
  'Asesor Comercial',
  'Asesor Comercial Aeropuerto',
  'Asesor Analista',
  'Analista de Servicio al Cliente',
  'Administrador',
  'DEV',
]);

// Feature flag: Jos dio luz verde 2026-09-25 para activar en stage/dev
// (presentacion en junta). Cambiar a true si hay que ocultar de nuevo.
const PRUEBA_COLOR_OCULTA = false;

export function puedeGestionarPruebaColor(rol: string | null | undefined): boolean {
  if (PRUEBA_COLOR_OCULTA) return false;
  return !!rol && ROLES_PRUEBA_COLOR.has(rol);
}

// Jos 2026-10-12: permisos separados.
// CREAR / SOLICITAR / REENVIAR / FINALIZAR seguimiento: solo analistas y admins.
// Jos 2026-11-24: ampliar a Asesores Comerciales — ellos tambien manejan el flujo
// de pruebas de color y revisiones anticipadas desde propuestas.
const ROLES_CREAR_PRUEBA_COLOR = new Set<string>([
  'Analista de Servicio al Cliente',
  'Asesor Comercial',
  'Asesor Comercial Aeropuerto',
  'Asesor Analista',
  'Administrador',
  'DEV',
]);
// APROBAR / RECHAZAR tarea de Revisión: solo area de Diseño.
const ROLES_REVISAR_PRUEBA_COLOR = new Set<string>([
  'Coordinador de Diseño',
  'Coordinador de Diseno',
  'Diseñador',
  'Diseñadores',
  'Administrador',
  'DEV',
]);
export function puedeCrearPruebaColor(rol: string | null | undefined): boolean {
  if (PRUEBA_COLOR_OCULTA) return false;
  return !!rol && ROLES_CREAR_PRUEBA_COLOR.has(rol);
}
export function puedeRevisarPruebaColor(rol: string | null | undefined): boolean {
  if (PRUEBA_COLOR_OCULTA) return false;
  return !!rol && ROLES_REVISAR_PRUEBA_COLOR.has(rol);
}
