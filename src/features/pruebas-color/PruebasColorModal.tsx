import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSocketPruebasColor } from '../../hooks/useSocket';
import { AlertCircle, AlertTriangle, Check, CheckCircle2, ChevronDown, Loader2, Paintbrush, Search, Send, Trash2, X, Upload, FileImage, ClipboardList, Plus, Users, XCircle, Flag, ChevronRight, ExternalLink, Printer, Download, Pencil } from 'lucide-react';
import { useThemeStore } from '../../store/themeStore';
import { useAuthStore } from '../../store/authStore';
import {
  pruebasColorService,
  PruebaColor,
  EstatusPruebaColor,
  ESTATUS_LABEL,
  puedeGestionarPruebaColor,
  puedeCrearPruebaColor,
  puedeRevisarPruebaColor,
  AccionResolverTarea,
  TareaAsociadaPruebaColor,
  TipoPrueba,
  PruebaColorCarpeta,
} from '../../services/pruebasColor.service';
import { propuestasService, SolicitudCara } from '../../services/propuestas.service';
import { uploadsService } from '../../services/uploads.service';
import { campanasService } from '../../services/campanas.service';
import { notificacionesService } from '../../services/notificaciones.service';
import { solicitudesService } from '../../services/solicitudes.service';
import { Catorcena } from '../../types';
import { formatDate } from '../../lib/utils';
import { BitacoraTareaArtes } from './BitacoraTareaArtes';

// Valida que un string sea un URL http(s) real. Rechaza basura como
// 'asdasd', 'mailto:...', 'javascript:...' o paths relativos. Jos
// 2026-10-12: evitar que pegues cualquier cosa en el campo de link.
function esUrlValido(str: string): boolean {
  const s = str.trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch { return false; }
}

// Jos 2026-10-23: slot individual del formulario "Nueva solicitud". Cada
// solicitud puede tener N artes y M circuitos; se envian como N*M pruebas
// (una por combinacion). Antes era 1 arte compartido por N circuitos.
interface SlotArte {
  // id local (no toca BD): keyed react render + remover slot especifico.
  id: string;
  file: File | null;
  url: string;        // url del upload; '' si no se ha subido
  enlaceExterno: string;
  nombreArte: string;
  uploading: boolean; // flag independiente por slot para subida en paralelo
  // Jos 2026-12-17 (Asana 1216760439486661): formato opcional (digitales
  // mixtos) y archivo de referencia (solo revisión/seguimiento/corrección).
  formato: string;
  referenciaUrl: string;
  referenciaNombre: string;
  uploadingRef: boolean;
}

let __slotArteSeq = 0;
function crearSlotArte(): SlotArte {
  __slotArteSeq += 1;
  return { id: `slot-${__slotArteSeq}`, file: null, url: '', enlaceExterno: '', nombreArte: '', uploading: false, formato: '', referenciaUrl: '', referenciaNombre: '', uploadingRef: false };
}

// Nombre de arte autogenerado a partir del filename. Elimina la extension
// y acorta a 120 chars (col nombre_arte en BD es VARCHAR 255 pero mantenemos
// un UX corto). El usuario puede editarlo luego.
function sanitizeNombreArte(filename: string): string {
  const sinExt = filename.replace(/\.[^./\\]+$/, '');
  return sinExt.slice(0, 120).trim() || 'Arte';
}

// Jos 2026-10-23: formato compacto de catorcena (periodo de pisada) para
// pintar en los dropdowns/listados de circuito. Devuelve "15 oct - 28 oct"
// o similar; cae a null si falta alguna fecha.
function formatPeriodo(inicio?: string | null, fin?: string | null): string | null {
  if (!inicio || !fin) return null;
  const toLocal = (s: string): Date | null => {
    // Soporta 'YYYY-MM-DD' y 'YYYY-MM-DDTHH:...' sin cambiarles la tz (parse local).
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };
  const ini = toLocal(inicio);
  const f = toLocal(fin);
  if (!ini || !f) return null;
  const mes = (d: Date) => d.toLocaleDateString('es-MX', { month: 'short' }).replace('.', '');
  const dia = (d: Date) => d.getDate();
  // Mismo mes → "15 - 28 oct". Distinto mes → "15 oct - 03 nov".
  if (ini.getMonth() === f.getMonth() && ini.getFullYear() === f.getFullYear()) {
    return `${dia(ini)} - ${dia(f)} ${mes(f)}`;
  }
  return `${dia(ini)} ${mes(ini)} - ${dia(f)} ${mes(f)}`;
}

// Akary 2026-12-03: etiqueta corta de la catorcena de un circuito
// ("Cat 14 / 2026"): la catorcena del catálogo donde cae inicio_periodo, como
// en el selector de circuitos. Si el periodo abarca varias: "Cat 14 - 16 /
// 2026". Devuelve null si no hay catálogo o la fecha no cae en ninguna; quien
// llama cae entonces al rango de fechas.
function etiquetaCatorcena(
  inicio: string | null | undefined,
  fin: string | null | undefined,
  catorcenas: Catorcena[],
): string | null {
  // Se compara solo la fecha ('YYYY-MM-DD'), sin hora ni zona horaria, igual
  // que formatPeriodo: así da lo mismo si llega '2026-07-07' o un ISO completo.
  const soloFecha = (s: string | null | undefined): string | null => {
    const m = s ? s.match(/^\d{4}-\d{2}-\d{2}/) : null;
    return m ? m[0] : null;
  };
  const buscar = (fecha: string | null): Catorcena | null => {
    if (!fecha) return null;
    return catorcenas.find(ct => {
      const desde = soloFecha(ct.fecha_inicio);
      const hasta = soloFecha(ct.fecha_fin);
      return !!desde && !!hasta && fecha >= desde && fecha <= hasta;
    }) || null;
  };
  const ini = buscar(soloFecha(inicio));
  if (!ini) return null;
  const f = buscar(soloFecha(fin));
  if (!f || (f.numero_catorcena === ini.numero_catorcena && f.a_o === ini.a_o)) {
    return `Cat ${ini.numero_catorcena} / ${ini.a_o}`;
  }
  return f.a_o === ini.a_o
    ? `Cat ${ini.numero_catorcena} - ${f.numero_catorcena} / ${ini.a_o}`
    : `Cat ${ini.numero_catorcena} / ${ini.a_o} - Cat ${f.numero_catorcena} / ${f.a_o}`;
}

// Akary 2026-12-03: clave del acordeón al que pertenece una prueba en la
// pestaña "Tareas".
//   - Modelo de carpetas (carpeta_id != null): UNA solicitud = UN acordeón.
//     Todas las pruebas de la solicitud comparten tarea_revision_id (la tarea
//     de Revisión multi-carpeta); el back lo fija al crear y lo conserva al
//     reenviar, y es la misma llave con la que arma las "hermanas" en
//     listarTareasAsociadas. Si la tarea no se pudo crear, cae a la carpeta.
//   - Pruebas legacy (sin carpeta): un acordeón por circuito, como siempre.
// Depende solo de la prueba (no de datos que cargan después) para que la clave
// no cambie entre renders y no se pierda qué acordeón estaba abierto.
function claveGrupoPrueba(p: PruebaColor): string {
  if (p.carpeta_id != null) {
    return p.tarea_revision_id != null ? `sol-t${p.tarea_revision_id}` : `sol-c${p.carpeta_id}`;
  }
  return `sc-${p.sc_id}`;
}

// Una carpeta (artículo único) dentro de una solicitud, con sus artes.
interface SeccionCarpeta {
  carpetaId: number;
  nombreArticulo: string;
  // TODOS los circuitos de la carpeta. La prueba solo guarda el primero
  // (sc_id "representativo"); la relación completa vive en la tabla M:N.
  scIds: number[];
  pruebas: PruebaColor[];
}

type GrupoTareas =
  | { tipo: 'circuito'; key: string; scId: number; cara: SolicitudCara | null; pruebas: PruebaColor[] }
  | { tipo: 'solicitud'; key: string; secciones: SeccionCarpeta[]; pruebas: PruebaColor[] };

interface Props {
  isOpen: boolean;
  onClose: () => void;
  propuestaId: number;
  // Nombre visible en el header (nombre de campaña o razón social).
  contextoNombre?: string;
  // Si viene preseleccionado, el dropdown de circuito se deshabilita y la
  // vista arranca en ese circuito (caso: abrir desde gestión de artes).
  initialScId?: number;
  // Jos 2026-10-12: abrir en el tab 'nueva' con el formulario listo para
  // subir una v2 (caso: analista entra desde la tarea de rechazo).
  initialTab?: 'pruebas' | 'nueva';
  // Jos 2026-11-12: deep-link desde Mis Tareas / Notificaciones. Si viene,
  // al cargar la lista de tareas de la prueba se abre el modal de atender
  // esa tarea específica automáticamente (evita que el usuario tenga que
  // navegar y clickear la tarea manualmente).
  initialTareaId?: number;
  // Jos 2026-12-17 (Asana 1216760439486661): desde Solicitudes el header dice
  // "Solicitud #" (la solicitud y su propuesta comparten id).
  origen?: 'propuesta' | 'solicitud';
}

// Modal reusable de Prueba de Color. Se usa desde 3 lugares:
// (1) listado de propuestas — sin initialScId (el usuario elige circuito).
// (2) listado de campañas — igual, sin initialScId.
// (3) gestión de artes (campaña con APS) — con initialScId preseleccionado.
export function PruebasColorModal({ isOpen, onClose, propuestaId, contextoNombre, initialScId, initialTab, initialTareaId, origen = 'propuesta' }: Props) {
  const isDark = useThemeStore(s => s.theme) === 'dark';
  const user = useAuthStore(s => s.user);
  const queryClient = useQueryClient();
  const puedeGestionar = puedeGestionarPruebaColor(user?.rol);
  // Jos 2026-10-12: permisos separados para controlar la UI.
  const puedeCrear = puedeCrearPruebaColor(user?.rol);
  const puedeRevisar = puedeRevisarPruebaColor(user?.rol);

  // Multi-select de circuitos. Feedback Jos 2026-10-06: hay casos donde una
  // sola prueba de color aplica a varios circuitos (ej. mismo arte en Renta
  // + Bonificacion del mismo mueble). Al solicitar, se crea una prueba por
  // cada circuito seleccionado.
  const [scIds, setScIds] = useState<number[]>(initialScId ? [initialScId] : []);
  // Jos 2026-12-01 (Fase 3): carga por "carpetas". Cada artículo único de
  // los circuitos seleccionados = 1 carpeta con su propio enlace_cliente y
  // su array de artes (uno o varios). Al enviar se crean N carpetas + UNA
  // tarea de revisión agrupando todo.
  //
  // Antes (legacy, se mantiene en el back): `artes` plano con producto
  // cartesiano circuitos × artes → UNA tarea por circuito. Se reemplaza aquí
  // por el modelo de carpetas; se conserva un slot vacío del legacy para
  // caso edge (0 carpetas aún → mostramos placeholder).
  const [carpetasForm, setCarpetasForm] = useState<Record<string, { enlaceCliente: string; artes: SlotArte[] }>>({});
  const [notas, setNotas] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Flag global: true si CUALQUIER slot (en cualquier carpeta) esta subiendo.
  const subiendoAlguno = useMemo(() => {
    for (const c of Object.values(carpetasForm)) {
      if (c.artes.some(a => (a.uploading || a.uploadingRef))) return true;
    }
    return false;
  }, [carpetasForm]);

  // Tab activo del modal rediseñado (#252). Pestañas: 'pruebas' (listado de
  // pruebas existentes agrupadas por circuito) y 'nueva' (formulario de
  // solicitud limpio). Feedback Jos 2026-10-06: separar consulta de
  // creacion para que el usuario no vea el formulario mezclado con la
  // lista de pruebas ya solicitadas.
  const [activeTab, setActiveTab] = useState<'pruebas' | 'nueva'>('pruebas');
  // Jos 2026-10-23: pestana superior PC / RA. El modulo se renombra a
  // "Revision de Artes Anticipada" y ahora alberga los 2 flujos. El tipo se
  // persiste en pruebas_color.tipo y determina el comportamiento al aprobar
  // (RA vincula a biblioteca, PC no).
  const [activeFlujo, setActiveFlujo] = useState<TipoPrueba>('prueba_color');

  // Acordeon de grupos. Jos 2026-10-12: por defecto TODOS minimizados; el
  // usuario expande solo el que le interesa.
  // Akary 2026-12-03: la clave ya no es el circuito sino claveGrupoPrueba()
  // ('sc-<circuito>' para pruebas legacy, 'sol-…' para una solicitud del
  // modelo de carpetas).
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const toggleGroup = (clave: string) => {
    setExpandedGroups(prev => {
      const next = new Set(prev);
      if (next.has(clave)) next.delete(clave); else next.add(clave);
      return next;
    });
  };


  // Reset al abrir/cerrar
  useEffect(() => {
    if (isOpen) {
      setScIds(initialScId ? [initialScId] : []);
      setCarpetasForm({});
      setNotas('');
      setError(null);
      setActiveTab(initialTab || 'pruebas');
      // Jos 2026-10-23: al abrir, siempre arranca en el flujo original
      // (Prueba de color). El usuario cambia a Revision Anticipada con la
      // pestana superior si lo necesita.
      setActiveFlujo('prueba_color');
      // Si abrimos directo en 'nueva' con circuito preseleccionado,
      // tambien expandimos ese grupo del acordeon. Las solicitudes del modelo
      // de carpetas que incluyen ese circuito se expanden más abajo, cuando
      // ya cargaron las pruebas.
      setExpandedGroups(new Set(initialScId ? [`sc-${initialScId}`] : []));
    }
  }, [isOpen, initialScId, initialTab]);


  // Circuitos de la propuesta (para el dropdown de selección).
  const carasQuery = useQuery({
    queryKey: ['propuesta-caras-prueba-color', propuestaId],
    queryFn: () => propuestasService.getCaras(propuestaId),
    enabled: isOpen && !!propuestaId,
  });

  // Jos 2026-12-01: catalogo de catorcenas para agrupar circuitos en el
  // selector por "Cat N / año" (antes se agrupaba por rango de fechas).
  const catorcenasQuery = useQuery({
    queryKey: ['catorcenas-all'],
    queryFn: () => solicitudesService.getCatorcenas(),
    enabled: isOpen,
    staleTime: 60 * 60 * 1000, // 1h: catalogo cambia poco
  });
  const catorcenas = catorcenasQuery.data?.data || [];

  // Pruebas de la propuesta. Fetch siempre que el modal este abierto para
  // que el usuario vea las pruebas existentes al reabrir sin tener que
  // reseleccionar circuito (feedback Jos 2026-10-06).
  const pruebasQuery = useQuery({
    queryKey: ['pruebas-color', 'propuesta', propuestaId],
    queryFn: () => pruebasColorService.listar({ propuesta_id: propuestaId }),
    enabled: isOpen && !!propuestaId,
  });

  // Akary 2026-12-03: carpetas de la propuesta. El listado solo trae el
  // circuito "representativo" de cada prueba; de aquí salen el nombre del
  // artículo y TODOS los circuitos de cada carpeta para pintar la solicitud
  // completa. No se usa para decidir a qué acordeón va una prueba (eso sale
  // de la propia prueba), así que si falla solo se pierde ese detalle. La
  // clave empieza con 'pruebas-color' para que el refresco en vivo
  // (useSocketPruebasColor) también la invalide.
  const carpetasQuery = useQuery({
    queryKey: ['pruebas-color', 'carpetas', 'propuesta', propuestaId],
    queryFn: () => pruebasColorService.listarCarpetas({ propuesta_id: propuestaId }),
    enabled: isOpen && !!propuestaId,
  });
  const carpetasPorId = useMemo(() => {
    const m = new Map<number, PruebaColorCarpeta>();
    for (const c of carpetasQuery.data || []) m.set(c.id, c);
    return m;
  }, [carpetasQuery.data]);

  // Jos 2026-11-27: real-time del modal — cuando otro usuario aprueba/
  // rechaza/reenvía una prueba del mismo circuito, la lista + tareas de
  // este modal se refrescan en vivo (antes había que recargar la página).
  useSocketPruebasColor(isOpen ? propuestaId : null);

  const pruebasAll = useMemo(() => pruebasQuery.data || [], [pruebasQuery.data]);
  // Jos 2026-11-12: cuando el deep-link trae initialTareaId (desde Mis
  // Tareas / Notificaciones), expandir todos los grupos de circuito para
  // que las PruebaCard se monten y puedan auto-abrir la tarea. Sin esto
  // los grupos quedan colapsados y nunca se renderiza la tarea. One-shot
  // con useRef para no re-expandir después de que el usuario colapse (bug
  // Akary "cada que pico tareas abre recepción"). Se resetea al cerrar
  // el modal (isOpen=false) o al limpiar el initialTareaId desde el padre.
  // Guardar el initialTareaId consumido (en vez de un boolean) para que un
  // deep-link nuevo (282092) que llega sin haber pasado por null — porque el
  // modal grande sigue montado desde el deep-link anterior (282087) — SÍ
  // vuelva a expandir los grupos. Feedback Akary 2026-11-13.
  const lastExpandedForTareaIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (!isOpen || !initialTareaId) {
      lastExpandedForTareaIdRef.current = null;
      return;
    }
    if (lastExpandedForTareaIdRef.current === initialTareaId) return;
    if (pruebasAll.length === 0) return;
    setExpandedGroups(new Set(pruebasAll.map(claveGrupoPrueba)));
    lastExpandedForTareaIdRef.current = initialTareaId;
  }, [isOpen, initialTareaId, pruebasAll]);


  // Akary 2026-11-13: trackear qué initialTareaId ya se auto-abrió desde el
  // padre PruebasColorModal (que NO se desmonta al cambiar de tab). Las
  // PruebaCard y TareasAsociadasSection SÍ se desmontan al cambiar entre
  // 'Prueba de color ↔ Revisión Anticipada' o 'Tareas ↔ Nueva solicitud',
  // así que su useRef interno se perdía y reabría el submodal. Con el state
  // acá arriba el id consumido sobrevive al remount. Se resetea sólo cuando
  // el modal se cierra.
  const [lastAutoOpenedTareaId, setLastAutoOpenedTareaId] = useState<number | null>(null);
  useEffect(() => {
    if (!isOpen) setLastAutoOpenedTareaId(null);
  }, [isOpen]);
  const effectiveInitialTareaId = (initialTareaId != null && initialTareaId !== lastAutoOpenedTareaId)
    ? initialTareaId
    : undefined;

  // Akary 2026-11-13: cuando llega initialTareaId cuya prueba madre pertenece
  // al OTRO flujo (p.ej. deep-link de Revisión de artes de una Revisión
  // Anticipada mientras el modal arrancó en 'prueba_color'), cambiar la
  // pestaña antes de expandir. Sin esto el modal se queda en el flujo
  // default y muestra una prueba equivocada ("picas Ver Prueba de Color de
  // #282012 y te manda a la prueba 39 que no es").
  const switchedFlujoForTareaRef = useRef<number | null>(null);
  useEffect(() => {
    if (!isOpen || !initialTareaId) {
      switchedFlujoForTareaRef.current = null;
      return;
    }
    if (switchedFlujoForTareaRef.current === initialTareaId) return;
    if (pruebasAll.length === 0) return;
    (async () => {
      try {
        const tarea = await notificacionesService.getById(initialTareaId);
        // Akary 2026-12-03: las tareas agrupadas (lotes y Seguimiento/Corrección
        // por carpeta) solo traen pruebaColorIds. Antes se leía únicamente
        // pruebaColorId y con esas tareas el modal se quedaba en 'Prueba de color'.
        const ids = idsPruebaDeContenido(tarea.contenido);
        const prueba = pruebasAll.find(p => ids.includes(p.id));
        if (!prueba) return;
        const flujo = (prueba.tipo || 'prueba_color') as TipoPrueba;
        setActiveFlujo(flujo);
        switchedFlujoForTareaRef.current = initialTareaId;
      } catch { /* silencioso */ }
    })();
  }, [isOpen, initialTareaId, pruebasAll]);

  // Jos 2026-10-23: contadores por flujo para los badges de la pestana
  // superior. Los registros viejos sin `tipo` cuentan como 'prueba_color'
  // (coincide con el default del back y del esquema).
  const countsPorFlujo = useMemo(() => {
    const c = { prueba_color: 0, revision_anticipada: 0 };
    for (const p of pruebasAll) {
      const t = (p.tipo || 'prueba_color') as TipoPrueba;
      if (t === 'revision_anticipada') c.revision_anticipada++;
      else c.prueba_color++;
    }
    return c;
  }, [pruebasAll]);
  // Jos 2026-10-23: cada pestana superior ve SOLO las pruebas de su tipo.
  const pruebasDelFlujo = useMemo(
    () => pruebasAll.filter(p => (p.tipo || 'prueba_color') === activeFlujo),
    [pruebasAll, activeFlujo],
  );

  // Jos 2026-11-24: crear multiples pruebas en UN solo batch — el back
  // agrupa todos los artes de un mismo circuito en UNA sola tarea de
  // Revisión (antes eran N tareas sueltas).
  // Jos 2026-12-01 (Fase 3): usamos el endpoint nuevo de carpetas en lugar del
  // batch legacy. El payload lleva N carpetas (una por articulo unico) con sus
  // circuitos + artes + enlace cliente; el back crea UNA sola tarea de
  // revision agrupando todo.
  const createMutation = useMutation({
    mutationFn: async (input: Parameters<typeof pruebasColorService.crearSolicitudCarpetas>[0]) => {
      await pruebasColorService.crearSolicitudCarpetas(input);
    },
    onSuccess: () => {
      setCarpetasForm({});
      setNotas('');
      setScIds(initialScId ? [initialScId] : []);
      queryClient.invalidateQueries({ queryKey: ['pruebas-color', 'propuesta', propuestaId] });
      queryClient.invalidateQueries({ queryKey: ['pruebas-color', 'carpetas', 'propuesta', propuestaId] });
    },
    onError: (e: Error) => setError(e.message),
  });

  const updateEstatusMutation = useMutation({
    mutationFn: ({ id, estatus }: { id: number; estatus: EstatusPruebaColor }) =>
      pruebasColorService.actualizarEstatus(id, estatus),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pruebas-color', 'propuesta', propuestaId] });
    },
    onError: (e: Error) => alert(e.message),
  });

  const deleteMutation = useMutation({
    mutationFn: pruebasColorService.eliminar,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pruebas-color', 'propuesta', propuestaId] });
      queryClient.invalidateQueries({ queryKey: ['pruebas-color', 'carpetas', 'propuesta', propuestaId] });
    },
    onError: (e: Error) => alert(e.message),
  });

  const circuitosSeleccionados = useMemo(() => {
    const caras = carasQuery.data || [];
    return scIds.map(id => caras.find(c => c.id === id)).filter(Boolean) as SolicitudCara[];
  }, [carasQuery.data, scIds]);

  // Jos 2026-12-01 (Fase 3): agrupa los circuitos seleccionados por artículo
  // único. Cada entrada = 1 "carpeta" visible en el form. El orden es estable
  // (alfa por articulo) para que el usuario no vea saltar las cards al
  // agregar/quitar circuitos. Clave: nombre_articulo (o 'Sin articulo').
  const carpetasAgrupadas = useMemo(() => {
    const map = new Map<string, SolicitudCara[]>();
    for (const c of circuitosSeleccionados) {
      const k = c.articulo || 'Sin articulo';
      const arr = map.get(k) || [];
      arr.push(c);
      map.set(k, arr);
    }
    return Array.from(map.entries())
      .map(([articulo, caras]) => ({ articulo, caras }))
      .sort((a, b) => a.articulo.localeCompare(b.articulo));
  }, [circuitosSeleccionados]);

  // Sincroniza el state de carpetasForm con los articulos actualmente
  // seleccionados: alta de nuevos (1 slot vacio + enlace cliente vacio) y
  // baja de articulos que ya no estan seleccionados. Los artes y enlaces de
  // carpetas que permanecen se conservan intactos — evita que al quitar y
  // reagregar un circuito el usuario pierda su carga.
  const carpetasAgrupadasKey = carpetasAgrupadas.map(c => c.articulo).join('|');
  useEffect(() => {
    setCarpetasForm(prev => {
      const next: Record<string, { enlaceCliente: string; artes: SlotArte[] }> = {};
      for (const g of carpetasAgrupadas) {
        if (prev[g.articulo]) {
          next[g.articulo] = prev[g.articulo];
        } else {
          next[g.articulo] = { enlaceCliente: '', artes: [crearSlotArte()] };
        }
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carpetasAgrupadasKey]);

  // Agrupacion de pruebas para el tab "Tareas" (solo el flujo activo).
  //
  // Akary 2026-12-03: antes era siempre un acordeón por circuito. Con el
  // modelo de carpetas (Fase 3) una solicitud crea N carpetas + UNA tarea de
  // Revisión, y cada prueba guarda solo el primer circuito de su artículo, así
  // que una sola solicitud salía partida en N acordeones con la misma tarea
  // repetida. Ahora:
  //   - Solicitud del modelo de carpetas -> UN acordeón, con una sección por
  //     artículo (carpeta).
  //   - Pruebas legacy (sin carpeta)     -> un acordeón por circuito, igual
  //     que antes.
  //
  // Jos 2026-10-12: dentro de cada grupo legacy las pruebas van ordenadas de
  // MAS RECIENTE a MAS VIEJA. Pendientes/revisión suelen ser las ultimas
  // creadas, por eso quedaban abajo en el orden natural del back.
  const gruposTareas = useMemo<GrupoTareas[]>(() => {
    const caras = carasQuery.data || [];
    const tsPrueba = (p: PruebaColor) => (p.created_at ? new Date(p.created_at).getTime() : 0) || p.id;
    const porClave = new Map<string, PruebaColor[]>();
    for (const p of pruebasDelFlujo) {
      const clave = claveGrupoPrueba(p);
      const arr = porClave.get(clave);
      if (arr) arr.push(p); else porClave.set(clave, [p]);
    }
    const grupos: GrupoTareas[] = [];
    for (const [key, lista] of porClave.entries()) {
      if (lista[0].carpeta_id == null) {
        const scId = lista[0].sc_id;
        grupos.push({
          tipo: 'circuito',
          key,
          scId,
          cara: caras.find(c => c.id === scId) || null,
          pruebas: [...lista].sort((a, b) => {
            const diff = tsPrueba(b) - tsPrueba(a);
            return diff !== 0 ? diff : b.id - a.id;
          }),
        });
        continue;
      }
      // Solicitud: una sección por carpeta. Orden estable (alfa por artículo,
      // igual que el formulario de "Nueva solicitud"); dentro, los artes por
      // su número (en este modelo `version` numera los artes de la carpeta).
      const porCarpeta = new Map<number, PruebaColor[]>();
      for (const p of lista) {
        const carpetaId = p.carpeta_id as number;
        const arr = porCarpeta.get(carpetaId);
        if (arr) arr.push(p); else porCarpeta.set(carpetaId, [p]);
      }
      const secciones: SeccionCarpeta[] = [];
      for (const [carpetaId, artes] of porCarpeta.entries()) {
        const carpeta = carpetasPorId.get(carpetaId);
        const scDeLasPruebas = Array.from(new Set(artes.map(a => a.sc_id)));
        secciones.push({
          carpetaId,
          nombreArticulo: carpeta?.nombre_articulo
            || caras.find(c => c.id === artes[0].sc_id)?.articulo
            || 'Artículo',
          scIds: carpeta && carpeta.sc_ids.length > 0 ? carpeta.sc_ids : scDeLasPruebas,
          pruebas: [...artes].sort((a, b) => (a.version - b.version) || (a.id - b.id)),
        });
      }
      secciones.sort((a, b) => a.nombreArticulo.localeCompare(b.nombreArticulo) || (a.carpetaId - b.carpetaId));
      grupos.push({ tipo: 'solicitud', key, secciones, pruebas: secciones.flatMap(s => s.pruebas) });
    }
    // Jos 2026-10-12: ordenar grupos por su prueba mas reciente (desc), asi
    // el grupo donde se acaba de crear la nueva prueba sale arriba.
    grupos.sort((a, b) => {
      const maxA = Math.max(...a.pruebas.map(tsPrueba));
      const maxB = Math.max(...b.pruebas.map(tsPrueba));
      return maxB - maxA;
    });
    return grupos;
  }, [pruebasDelFlujo, carasQuery.data, carpetasPorId]);

  // Filtro "por circuito". Una solicitud se muestra COMPLETA si alguna de sus
  // carpetas incluye un circuito seleccionado (no se parte: sus tareas son de
  // toda la solicitud).
  const gruposVisibles = useMemo(() => {
    if (scIds.length === 0) return gruposTareas; // sin filtro muestra todas
    const seleccion = new Set(scIds);
    return gruposTareas.filter(g => g.tipo === 'circuito'
      ? seleccion.has(g.scId)
      : g.secciones.some(s => s.scIds.some(id => seleccion.has(id))));
  }, [gruposTareas, scIds]);

  // Deep-link con circuito preseleccionado (gestión de artes): además del
  // grupo legacy de ese circuito (que se expande al abrir), expandir las
  // solicitudes que lo incluyen y abrir en el flujo donde viven sus pruebas.
  // One-shot por apertura, y espera a que carguen las carpetas para conocer
  // todos los circuitos de cada una.
  // Se calcula sobre las pruebas de AMBOS flujos y no sobre gruposTareas (que
  // solo trae el flujo activo): el modal siempre arranca en 'Prueba de color'
  // y la solicitud puede vivir en 'Revisión Anticipada'.
  const expandedForInitialScRef = useRef<number | null>(null);
  useEffect(() => {
    if (!isOpen || !initialScId) {
      expandedForInitialScRef.current = null;
      return;
    }
    if (expandedForInitialScRef.current === initialScId) return;
    if (!pruebasQuery.data || carpetasQuery.isLoading) return;
    expandedForInitialScRef.current = initialScId;
    const claves = new Set<string>();
    // Pruebas de ese circuito, en cualquiera de los dos flujos.
    const delCircuito: PruebaColor[] = [];
    for (const p of pruebasQuery.data) {
      const circuitosCarpeta = p.carpeta_id != null ? carpetasPorId.get(p.carpeta_id)?.sc_ids : undefined;
      if (p.sc_id !== initialScId && !circuitosCarpeta?.includes(initialScId)) continue;
      delCircuito.push(p);
      if (p.carpeta_id != null) claves.add(claveGrupoPrueba(p));
    }
    if (claves.size > 0) {
      setExpandedGroups(prev => new Set([...prev, ...claves]));
    }
    // Akary 2026-12-03: abrir en el flujo donde está lo que se viene a ver. A
    // esta entrada se llega desde el aviso de rechazo ("Subir nueva versión"),
    // así que mandan las rechazadas de ese circuito y, si no hay, todas. Solo
    // se cambia a 'Revisión Anticipada' si ninguna vive en 'Prueba de color'.
    const rechazadas = delCircuito.filter(p => p.estatus === 'rechazada');
    const relevantes = rechazadas.length > 0 ? rechazadas : delCircuito;
    if (relevantes.length > 0 && relevantes.every(p => (p.tipo || 'prueba_color') === 'revision_anticipada')) {
      setActiveFlujo('revision_anticipada');
    }
  }, [isOpen, initialScId, pruebasQuery.data, carpetasQuery.isLoading, carpetasPorId]);

  const circuitoLabel = useMemo(() => {
    // Se usa cuando initialScId esta set — un solo circuito.
    const c = (carasQuery.data || []).find(x => x.id === initialScId);
    if (!c) return '';
    // Jos 2026-10-23: incluir catorcena para contexto rapido.
    // Akary 2026-12-03: la catorcena ("Cat 14 / 2026"); el rango de fechas
    // queda como respaldo si no está en el catálogo.
    const periodo = etiquetaCatorcena(c.inicio_periodo, c.fin_periodo, catorcenasQuery.data?.data || [])
      || formatPeriodo(c.inicio_periodo, c.fin_periodo);
    const base = `${c.articulo || 'Sin articulo'} · ${c.formato || 'Sin formato'} · ${c.plaza || c.ciudad || c.estados || 'Sin plaza'}`;
    return periodo ? `${base} · ${periodo}` : base;
  }, [carasQuery.data, initialScId, catorcenasQuery.data]);

  // Jos 2026-10-23: subida multi-archivo. Reemplaza el archivo del slot
  // indicado por el primer file, y los demas files se agregan como slots
  // nuevos al final. Nombre_arte se autogenera del filename si el slot no
  // tiene nombre todavia.
  // Jos 2026-12-01 (Fase 3): operaciones de slot ahora anidadas por carpeta
  // (articulo). Cada carpeta tiene su propio array de artes. El API es el
  // mismo pero ahora lleva `articulo` para localizar la carpeta correcta.
  const handleUploadFiles = async (articulo: string, slotId: string, files: File[]) => {
    if (!files.length) return;
    setError(null);
    setCarpetasForm(prev => {
      const target = prev[articulo];
      if (!target) return prev;
      return { ...prev, [articulo]: { ...target, artes: target.artes.map(s => s.id === slotId ? { ...s, uploading: true } : s) } };
    });
    try {
      const uploads = await Promise.all(
        files.map(f => uploadsService.uploadFile(f, 'pruebas-color').then(r => ({ file: f, url: r.url }))),
      );
      setCarpetasForm(prev => {
        const target = prev[articulo];
        if (!target) return prev;
        const nextArtes = [...target.artes];
        const idx = nextArtes.findIndex(s => s.id === slotId);
        if (idx === -1) return prev;
        const first = uploads[0];
        nextArtes[idx] = {
          ...nextArtes[idx],
          file: first.file,
          url: first.url,
          nombreArte: nextArtes[idx].nombreArte || sanitizeNombreArte(first.file.name),
          uploading: false,
        };
        for (let i = 1; i < uploads.length; i++) {
          nextArtes.push({
            ...crearSlotArte(),
            file: uploads[i].file,
            url: uploads[i].url,
            nombreArte: sanitizeNombreArte(uploads[i].file.name),
          });
        }
        return { ...prev, [articulo]: { ...target, artes: nextArtes } };
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al subir archivo');
      setCarpetasForm(prev => {
        const target = prev[articulo];
        if (!target) return prev;
        return { ...prev, [articulo]: { ...target, artes: target.artes.map(s => s.id === slotId ? { ...s, uploading: false } : s) } };
      });
    }
  };

  const actualizarSlot = (articulo: string, slotId: string, patch: Partial<SlotArte>) => {
    setCarpetasForm(prev => {
      const target = prev[articulo];
      if (!target) return prev;
      return { ...prev, [articulo]: { ...target, artes: target.artes.map(s => s.id === slotId ? { ...s, ...patch } : s) } };
    });
  };
  const quitarSlot = (articulo: string, slotId: string) => {
    setCarpetasForm(prev => {
      const target = prev[articulo];
      if (!target || target.artes.length <= 1) return prev;
      return { ...prev, [articulo]: { ...target, artes: target.artes.filter(s => s.id !== slotId) } };
    });
  };
  const agregarSlot = (articulo: string) => {
    setCarpetasForm(prev => {
      const target = prev[articulo];
      if (!target) return prev;
      return { ...prev, [articulo]: { ...target, artes: [...target.artes, crearSlotArte()] } };
    });
  };
  const actualizarEnlaceCliente = (articulo: string, enlaceCliente: string) => {
    setCarpetasForm(prev => {
      const target = prev[articulo];
      if (!target) return prev;
      return { ...prev, [articulo]: { ...target, enlaceCliente } };
    });
  };

  if (!isOpen) return null;

  // Jos 2026-10-23: textos dependientes del flujo activo.
  const flujoLabels = activeFlujo === 'revision_anticipada'
    ? {
        singular: 'revisión anticipada',
        plural: 'revisiones anticipadas',
        solicitar: 'Solicitar revisión anticipada',
        solicitarPrimera: 'Solicitar primera revisión',
        emptyTitle: 'Aún no hay revisiones anticipadas',
        emptyFiltered: 'Sin revisiones anticipadas en los circuitos filtrados',
        sinPermiso: 'Tu rol no puede solicitar revisiones anticipadas.',
      }
    : {
        singular: 'prueba de color',
        plural: 'pruebas de color',
        solicitar: 'Solicitar prueba',
        solicitarPrimera: 'Solicitar primera prueba',
        emptyTitle: 'Aún no hay pruebas de color',
        emptyFiltered: 'Sin pruebas en los circuitos filtrados',
        sinPermiso: 'Tu rol no puede solicitar pruebas de color.',
      };

  const inputCls = `w-full rounded-lg border px-3 py-2 text-sm ${
    isDark ? 'bg-zinc-800 border-zinc-700 text-white placeholder:text-zinc-600'
           : 'bg-white border-gray-300 text-gray-900 placeholder:text-gray-400'
  }`;
  const labelCls = `text-xs font-medium mb-1 block ${isDark ? 'text-zinc-400' : 'text-gray-500'}`;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      {/* Feedback usuario 2026-09-25: el dropdown de "Selecciona un circuito"
          se cortaba porque el modal contenedor tenia overflow-y-auto y el
          panel absolute quedaba clippeado. Fix definitivo: el CircuitoCombobox
          usa position:fixed calculado por getBoundingClientRect (ver mas
          abajo), asi NUNCA se corta sin importar el tamaño del modal. Aqui
          solo se ajusta el layout a flex-col con el scroll en el body para
          que sea consistente. */}
      <div className={`w-full max-w-4xl rounded-2xl shadow-2xl border max-h-[95dvh] flex flex-col max-lg:landscape:h-[100dvh] max-lg:landscape:max-h-[100dvh] max-lg:landscape:rounded-none max-lg:landscape:mx-0 ${
        isDark ? 'bg-zinc-900 border-zinc-800' : 'bg-white border-gray-200'
      }`}>
        {/* Header */}
        <div className={`flex items-start justify-between px-5 py-4 border-b flex-shrink-0 ${
          isDark ? 'bg-zinc-900 border-zinc-800' : 'bg-white border-gray-200'
        }`}>
          <div className="flex items-start gap-3">
            <div className={`h-9 w-9 shrink-0 rounded-lg flex items-center justify-center ${
              isDark ? 'bg-fuchsia-500/15' : 'bg-fuchsia-50'
            }`}>
              <Paintbrush className={`h-5 w-5 ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-600'}`} />
            </div>
            <div>
              <h3 className={`text-base font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>
                Revisión de Artes Anticipada
              </h3>
              <p className={`mt-0.5 text-xs ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                {origen === 'solicitud' ? 'Solicitud' : 'Propuesta'} #{propuestaId}{contextoNombre ? ` · ${contextoNombre}` : ''}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className={`p-1.5 rounded-lg ${isDark ? 'hover:bg-zinc-800 text-zinc-400' : 'hover:bg-gray-100 text-gray-400'}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Barra de FLUJO (Jos 2026-10-23) — pestana superior PC / RA. Cada
            flujo es independiente: contadores, listado y creacion. */}
        <div className={`px-5 pt-3 flex-shrink-0 ${isDark ? 'bg-zinc-900' : 'bg-white'}`}>
          <div className={`inline-flex rounded-lg border p-0.5 ${isDark ? 'bg-zinc-800/60 border-zinc-700' : 'bg-gray-50 border-gray-200'}`}>
            <FlujoButton
              active={activeFlujo === 'prueba_color'}
              onClick={() => setActiveFlujo('prueba_color')}
              isDark={isDark}
              label="Prueba de color"
              badge={countsPorFlujo.prueba_color}
            />
            <FlujoButton
              active={activeFlujo === 'revision_anticipada'}
              onClick={() => setActiveFlujo('revision_anticipada')}
              isDark={isDark}
              label="Revisión Anticipada"
              badge={countsPorFlujo.revision_anticipada}
            />
          </div>
        </div>

        {/* Barra de tabs (#252) — separar consulta de creacion para que el
            formulario no se mezcle con la lista de pruebas existentes. */}
        <div className={`flex items-stretch gap-1 px-5 pt-3 border-b flex-shrink-0 ${isDark ? 'border-zinc-800 bg-zinc-900' : 'border-gray-200 bg-white'}`}>
          <TabButton
            active={activeTab === 'pruebas'}
            onClick={() => setActiveTab('pruebas')}
            isDark={isDark}
            icon={<ClipboardList className="h-4 w-4" />}
            label="Tareas"
            badge={pruebasDelFlujo.length}
          />
          {puedeCrear && (
            <TabButton
              active={activeTab === 'nueva'}
              onClick={() => setActiveTab('nueva')}
              isDark={isDark}
              icon={<Plus className="h-4 w-4" />}
              label="Nueva solicitud"
            />
          )}
        </div>

        {/* Body — flex-1 con overflow interno para que el dropdown absolute
            no se corte pero el modal aun respete max-h-[92vh]. */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {activeTab === 'pruebas' && (
            <div className="space-y-4">
              {/* Filtro de circuitos (colapsable visualmente). Siempre
                  visible pero compacto arriba del listado. */}
              {!initialScId && (carasQuery.data || []).length > 1 && (
                <div className={`rounded-lg border p-3 ${isDark ? 'bg-zinc-800/40 border-zinc-800' : 'bg-gray-50 border-gray-200'}`}>
                  <div className={`text-[11px] font-medium mb-1.5 flex items-center justify-between ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                    <span>Filtrar por circuito</span>
                    {scIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setScIds([])}
                        className={`text-[10px] px-1.5 py-0.5 rounded ${isDark ? 'text-zinc-500 hover:text-zinc-300 hover:bg-zinc-700/50' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-200'}`}
                      >
                        Limpiar filtro
                      </button>
                    )}
                  </div>
                  <CircuitoCombobox
                    caras={carasQuery.data || []}
                    catorcenas={catorcenas}
                    isLoading={carasQuery.isLoading}
                    selectedIds={scIds}
                    onToggle={(id) => setScIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])}
                    onToggleBulk={(ids, selected) => {
                      setScIds(prev => {
                        const prevSet = new Set(prev);
                        if (selected) ids.forEach(i => prevSet.add(i));
                        else ids.forEach(i => prevSet.delete(i));
                        return Array.from(prevSet);
                      });
                    }}
                    onClear={() => setScIds([])}
                    isDark={isDark}
                  />
                  <CircuitosSeleccionadosAgrupados
                    caras={circuitosSeleccionados}
                    catorcenas={catorcenas}
                    onRemoveOne={(id) => setScIds(prev => prev.filter(x => x !== id))}
                    onRemoveGroup={(ids) => {
                      const toRemove = new Set(ids);
                      setScIds(prev => prev.filter(x => !toRemove.has(x)));
                    }}
                    isDark={isDark}
                  />
                </div>
              )}

              {initialScId && (
                <div className={`px-3 py-2 rounded-lg border text-sm flex items-center gap-2 ${isDark ? 'bg-fuchsia-500/10 border-fuchsia-500/30 text-fuchsia-200' : 'bg-fuchsia-50 border-fuchsia-200 text-fuchsia-800'}`}>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${isDark ? 'bg-fuchsia-500/20' : 'bg-fuchsia-100'}`}>Circuito</span>
                  <span className="truncate">{circuitoLabel || `#${initialScId}`}</span>
                </div>
              )}

              {/* Loader / vacío */}
              {pruebasQuery.isLoading && (
                <div className={`py-10 text-center text-sm flex items-center justify-center gap-2 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                  <Loader2 className="h-4 w-4 animate-spin" /> Cargando pruebas...
                </div>
              )}
              {!pruebasQuery.isLoading && gruposVisibles.length === 0 && (
                <div className={`py-10 px-6 text-center rounded-lg border-2 border-dashed ${isDark ? 'border-zinc-800 text-zinc-500' : 'border-gray-200 text-gray-400'}`}>
                  <Paintbrush className="h-8 w-8 mx-auto mb-2 opacity-50" />
                  <div className="text-sm font-medium mb-1">
                    {scIds.length > 0 ? flujoLabels.emptyFiltered : flujoLabels.emptyTitle}
                  </div>
                  {puedeGestionar && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('nueva')}
                      className={`mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${isDark ? 'bg-fuchsia-500/15 text-fuchsia-300 hover:bg-fuchsia-500/25' : 'bg-fuchsia-50 text-fuchsia-700 hover:bg-fuchsia-100'}`}
                    >
                      <Plus className="h-3 w-3" /> {flujoLabels.solicitarPrimera}
                    </button>
                  )}
                </div>
              )}

              {/* Listado — acordeon colapsable. Un grupo por solicitud (modelo
                  de carpetas) o por circuito (pruebas legacy). */}
              {gruposVisibles.length > 0 && (
                <div className="space-y-3">
                  {gruposVisibles.map(grupo => {
                    const colapsado = !expandedGroups.has(grupo.key);
                    const resumenEstatus = (() => {
                      const counts: Record<string, number> = {};
                      for (const p of grupo.pruebas) counts[p.estatus] = (counts[p.estatus] || 0) + 1;
                      return counts;
                    })();
                    if (grupo.tipo === 'solicitud') {
                      // Akary 2026-12-03: UNA solicitud = UN acordeón (antes
                      // salía un acordeón por cada circuito de la solicitud).
                      const referencia = grupo.pruebas[0];
                      const articulos = grupo.secciones.map(s => s.nombreArticulo).join(', ');
                      const totalArticulos = grupo.secciones.length;
                      const totalArtes = grupo.pruebas.length;
                      // Resumen por ETIQUETA visible: varios estatus se leen
                      // igual (p. ej. 'arte_aprobado' y 'aprobada' = "Aprobado").
                      const resumenPorEtiqueta: Record<string, number> = {};
                      for (const [est, n] of Object.entries(resumenEstatus)) {
                        const etiqueta = ESTATUS_LABEL[est as EstatusPruebaColor] || est;
                        resumenPorEtiqueta[etiqueta] = (resumenPorEtiqueta[etiqueta] || 0) + n;
                      }
                      return (
                        <div key={grupo.key} className={`rounded-lg border overflow-hidden ${isDark ? 'border-zinc-800' : 'border-gray-200'}`}>
                          <button
                            type="button"
                            onClick={() => toggleGroup(grupo.key)}
                            className={`w-full flex items-center gap-2 px-3 py-2 text-left transition-colors ${isDark ? 'bg-zinc-900/60 hover:bg-zinc-800/80' : 'bg-gray-50 hover:bg-gray-100'}`}
                            title={colapsado ? 'Expandir solicitud' : 'Colapsar solicitud'}
                          >
                            <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-600'} ${colapsado ? '-rotate-90' : ''}`} />
                            <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded font-medium ${isDark ? 'bg-fuchsia-500/15 text-fuchsia-300' : 'bg-fuchsia-50 text-fuchsia-700'}`}>Solicitud</span>
                            <span className="min-w-0 flex-1 truncate" title={articulos}>
                              <span className={`text-xs font-semibold ${isDark ? 'text-zinc-200' : 'text-gray-800'}`}>{articulos}</span>
                              <span className={`text-[11px] ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>
                                {' '}· {formatDate(referencia.created_at)} · {referencia.created_by_nombre}
                              </span>
                            </span>
                            <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded ${isDark ? 'bg-zinc-800 text-zinc-400' : 'bg-gray-100 text-gray-600'}`}>
                              {totalArticulos} {totalArticulos === 1 ? 'artículo' : 'artículos'}
                            </span>
                            <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded ${isDark ? 'bg-zinc-800 text-zinc-400' : 'bg-gray-100 text-gray-600'}`}>
                              {totalArtes} {totalArtes === 1 ? 'arte' : 'artes'}
                            </span>
                            {colapsado && (
                              <span className={`shrink-0 flex items-center gap-1 text-[10px] ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                                {Object.entries(resumenPorEtiqueta).slice(0, 3).map(([etiqueta, n]) => (
                                  <span key={etiqueta} className={`px-1.5 py-0.5 rounded border ${isDark ? 'border-zinc-700' : 'border-gray-200'}`}>
                                    {etiqueta}: {n}
                                  </span>
                                ))}
                              </span>
                            )}
                          </button>
                          {!colapsado && (
                            <div className={`px-3 py-2 ${isDark ? 'bg-zinc-950/40' : 'bg-white'}`}>
                              <SolicitudCarpetasCard
                                secciones={grupo.secciones}
                                pruebas={grupo.pruebas}
                                caras={carasQuery.data || []}
                                catorcenas={catorcenas}
                                isDark={isDark}
                                puedeGestionar={puedeGestionar}
                                puedeCrear={puedeCrear}
                                puedeRevisar={puedeRevisar}
                                isUpdating={updateEstatusMutation.isPending || deleteMutation.isPending}
                                initialTareaId={effectiveInitialTareaId}
                                onInitialTareaIdConsumed={(id) => setLastAutoOpenedTareaId(id)}
                                onDelete={(pid) => {
                                  const p = grupo.pruebas.find(x => x.id === pid);
                                  if (p && confirm(`¿Eliminar la prueba v${p.version} (${p.nombre_arte || 'sin nombre'})?`)) {
                                    deleteMutation.mutate(pid);
                                  }
                                }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    }
                    return (
                      <div key={grupo.key} className={`rounded-lg border overflow-hidden ${isDark ? 'border-zinc-800' : 'border-gray-200'}`}>
                        <button
                          type="button"
                          onClick={() => toggleGroup(grupo.key)}
                          className={`w-full flex items-center gap-2 px-3 py-2 text-left transition-colors ${isDark ? 'bg-zinc-900/60 hover:bg-zinc-800/80' : 'bg-gray-50 hover:bg-gray-100'}`}
                          title={colapsado ? 'Expandir grupo' : 'Colapsar grupo'}
                        >
                          <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-600'} ${colapsado ? '-rotate-90' : ''}`} />
                          <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${isDark ? 'bg-fuchsia-500/15 text-fuchsia-300' : 'bg-fuchsia-50 text-fuchsia-700'}`}>#{grupo.scId}</span>
                          <span className={`text-xs font-semibold ${isDark ? 'text-zinc-200' : 'text-gray-800'}`}>
                            {grupo.cara?.articulo || 'Circuito'}
                          </span>
                          {grupo.cara && (
                            <span
                              className={`text-[11px] truncate ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}
                              title={formatPeriodo(grupo.cara.inicio_periodo, grupo.cara.fin_periodo) || undefined}
                            >
                              · {grupo.cara.formato || 'Sin formato'} · {grupo.cara.plaza || grupo.cara.ciudad || grupo.cara.estados || 'Sin plaza'}
                              {(() => {
                                // Jos 2026-10-23: catorcena en el header del grupo.
                                // Akary 2026-12-03: "Cat 14 / 2026" en vez del rango de
                                // fechas, que queda en el tooltip y como respaldo si la
                                // catorcena no está en el catálogo.
                                const periodo = etiquetaCatorcena(grupo.cara.inicio_periodo, grupo.cara.fin_periodo, catorcenas)
                                  || formatPeriodo(grupo.cara.inicio_periodo, grupo.cara.fin_periodo);
                                return periodo ? ` · ${periodo}` : '';
                              })()}
                            </span>
                          )}
                          <span className={`ml-auto shrink-0 text-[10px] px-1.5 py-0.5 rounded ${isDark ? 'bg-zinc-800 text-zinc-400' : 'bg-gray-100 text-gray-600'}`}>
                            {grupo.pruebas.length} {grupo.pruebas.length === 1 ? 'prueba' : 'pruebas'}
                          </span>
                          {colapsado && (
                            <span className={`shrink-0 flex items-center gap-1 text-[10px] ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                              {Object.entries(resumenEstatus).slice(0, 3).map(([est, n]) => (
                                <span key={est} className={`px-1.5 py-0.5 rounded border ${isDark ? 'border-zinc-700' : 'border-gray-200'}`}>
                                  {ESTATUS_LABEL[est as EstatusPruebaColor] || est}: {n}
                                </span>
                              ))}
                            </span>
                          )}
                        </button>
                        {!colapsado && (
                          <div className={`px-3 py-2 space-y-2 ${isDark ? 'bg-zinc-950/40' : 'bg-white'}`}>
                            {/* Jos 2026-11-27: colapsar en UNA card las pruebas que comparten
                                tarea_revision_id (= mismo batch). Agrupa dentro del circuito. */}
                            {(() => {
                              const subgrupos: Array<{ key: string; pruebas: PruebaColor[] }> = [];
                              const porTarea = new Map<number, PruebaColor[]>();
                              const individuales: PruebaColor[] = [];
                              for (const p of grupo.pruebas) {
                                if (p.tarea_revision_id != null) {
                                  const arr = porTarea.get(p.tarea_revision_id) || [];
                                  arr.push(p);
                                  porTarea.set(p.tarea_revision_id, arr);
                                } else {
                                  individuales.push(p);
                                }
                              }
                              for (const [tareaId, arr] of porTarea.entries()) {
                                // Preservar orden: por version desc (mas reciente primero).
                                arr.sort((a, b) => b.version - a.version);
                                subgrupos.push({ key: `t${tareaId}`, pruebas: arr });
                              }
                              for (const p of individuales) {
                                subgrupos.push({ key: `p${p.id}`, pruebas: [p] });
                              }
                              // Ordenar subgrupos: el del arte mas reciente primero.
                              const tsPrueba = (p: PruebaColor) => (p.created_at ? new Date(p.created_at).getTime() : 0) || p.id;
                              subgrupos.sort((a, b) => {
                                const maxA = Math.max(...a.pruebas.map(tsPrueba));
                                const maxB = Math.max(...b.pruebas.map(tsPrueba));
                                return maxB - maxA;
                              });

                              return subgrupos.map(sg => {
                                if (sg.pruebas.length > 1) {
                                  return (
                                    <PruebaBatchCard
                                      key={sg.key}
                                      pruebas={sg.pruebas}
                                      cara={grupo.cara}
                                      catorcenas={catorcenas}
                                      isDark={isDark}
                                      puedeGestionar={puedeGestionar}
                                      puedeCrear={puedeCrear}
                                      puedeRevisar={puedeRevisar}
                                      isUpdating={updateEstatusMutation.isPending || deleteMutation.isPending}
                                      initialTareaId={effectiveInitialTareaId}
                                      onInitialTareaIdConsumed={(id) => setLastAutoOpenedTareaId(id)}
                                      onDelete={(pid) => {
                                        const p = sg.pruebas.find(x => x.id === pid);
                                        if (p && confirm(`¿Eliminar la prueba v${p.version} (${p.nombre_arte || 'sin nombre'})?`)) {
                                          deleteMutation.mutate(pid);
                                        }
                                      }}
                                    />
                                  );
                                }
                                const p = sg.pruebas[0];
                                return (
                                  <PruebaCard
                                    key={p.id}
                                    prueba={p}
                                    cara={grupo.cara}
                                    catorcenas={catorcenas}
                                    isDark={isDark}
                                    puedeGestionar={puedeGestionar}
                                    puedeCrear={puedeCrear}
                                    puedeRevisar={puedeRevisar}
                                    isUpdating={updateEstatusMutation.isPending || deleteMutation.isPending}
                                    totalVersiones={grupo.pruebas.length}
                                    initialTareaId={effectiveInitialTareaId}
                                    onInitialTareaIdConsumed={(id) => setLastAutoOpenedTareaId(id)}
                                    onDelete={() => {
                                      if (confirm(`¿Eliminar la prueba v${p.version}?`)) deleteMutation.mutate(p.id);
                                    }}
                                  />
                                );
                              });
                            })()}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'nueva' && puedeCrear && (
            <div className="space-y-4">
              <div className={`rounded-lg border p-3 ${isDark ? 'bg-zinc-800/40 border-zinc-800' : 'bg-gray-50 border-gray-200'}`}>
                <label className={labelCls}>Circuito(s) a solicitar *</label>
                {initialScId ? (
                  <div className={`px-3 py-2 rounded-lg border text-sm ${isDark ? 'bg-zinc-900 border-zinc-700 text-zinc-200' : 'bg-white border-gray-300 text-gray-800'}`}>
                    {circuitoLabel || `Circuito #${initialScId}`}
                  </div>
                ) : (
                  <>
                    <CircuitoCombobox
                      caras={carasQuery.data || []}
                      catorcenas={catorcenas}
                      isLoading={carasQuery.isLoading}
                      selectedIds={scIds}
                      onToggle={(id) => setScIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])}
                      onToggleBulk={(ids, selected) => {
                        setScIds(prev => {
                          const prevSet = new Set(prev);
                          if (selected) ids.forEach(i => prevSet.add(i));
                          else ids.forEach(i => prevSet.delete(i));
                          return Array.from(prevSet);
                        });
                      }}
                      onClear={() => setScIds([])}
                      isDark={isDark}
                    />
                    <CircuitosSeleccionadosAgrupados
                      caras={circuitosSeleccionados}
                      catorcenas={catorcenas}
                      onRemoveOne={(id) => setScIds(prev => prev.filter(x => x !== id))}
                      onRemoveGroup={(ids) => {
                        const toRemove = new Set(ids);
                        setScIds(prev => prev.filter(x => !toRemove.has(x)));
                      }}
                      isDark={isDark}
                    />
                    {(() => {
                      // Jos 2026-12-01 (Fase 3): resumen del total de artes
                      // que se van a mandar (suma por todas las carpetas).
                      let artesTotal = 0;
                      // Jos 2026-12-17 (ticket IMU 82501): un arte con puro
                      // nombre (sin archivo) también cuenta como versión; va
                      // sin archivo y con el enlace del cliente de su carpeta.
                      let sinArchivo = 0;
                      // Aylin/IMU 2026-12-15 (vía Jos): carpetas que van solo
                      // con el enlace del cliente, sin artes.
                      let soloEnlace = 0;
                      for (const c of Object.values(carpetasForm)) {
                        let conArte = false;
                        for (const a of c.artes) {
                          if (a.url) { artesTotal++; conArte = true; }
                          else if (a.nombreArte.trim()) { artesTotal++; sinArchivo++; conArte = true; }
                        }
                        if (!conArte && c.enlaceCliente.trim()) soloEnlace++;
                      }
                      if (artesTotal === 0 && carpetasAgrupadas.length === 0) return null;
                      const detalles: string[] = [];
                      if (sinArchivo > 0) detalles.push(`${sinArchivo} solo con nombre, sin archivo`);
                      if (soloEnlace > 0) detalles.push(`${soloEnlace} solo con enlace del cliente`);
                      return (
                        <p className={`mt-2 text-[11px] ${isDark ? 'text-amber-300/80' : 'text-amber-700'}`}>
                          Se enviarán {carpetasAgrupadas.length} artículo{carpetasAgrupadas.length === 1 ? '' : 's'} con {artesTotal || 0} arte{artesTotal === 1 ? '' : 's'} en total{detalles.length > 0 ? ` (${detalles.join(', ')})` : ''}.
                        </p>
                      );
                    })()}
                  </>
                )}
              </div>

              {/* Jos 2026-12-01 (Fase 3): un bloque "carpeta" por artículo
                  único. Dentro de cada carpeta: enlace cliente (editable) +
                  slots de artes. Al enviar se crea UNA solicitud con N
                  carpetas y UNA tarea de revisión para todas. */}
              {carpetasAgrupadas.length === 0 ? (
                <div className={`rounded-lg border-2 border-dashed p-6 text-center text-xs ${isDark ? 'border-zinc-700 text-zinc-500' : 'border-gray-300 text-gray-500'}`}>
                  Selecciona al menos un artículo arriba para cargar sus artes.
                </div>
              ) : (
                <div className="space-y-4">
                  {carpetasAgrupadas.map(g => {
                    const carpeta = carpetasForm[g.articulo];
                    if (!carpeta) return null;
                    const plaza = g.caras[0].plaza || g.caras[0].ciudad || g.caras[0].estados || 'Sin plaza';
                    const formato = g.caras[0].formato || 'Sin formato';
                    // Resumen catorcenas únicas / circuitos
                    const periodosUnicos = new Set<string>();
                    for (const c of g.caras) {
                      if (c.inicio_periodo && c.fin_periodo) periodosUnicos.add(`${c.inicio_periodo}|${c.fin_periodo}`);
                    }
                    return (
                      <div key={g.articulo} className={`rounded-lg border ${isDark ? 'border-fuchsia-500/30 bg-fuchsia-500/5' : 'border-fuchsia-200 bg-fuchsia-50/40'}`}>
                        <div className={`px-3 py-2 border-b flex items-center justify-between gap-2 ${isDark ? 'border-fuchsia-500/30' : 'border-fuchsia-200'}`}>
                          <div className="min-w-0 flex items-center gap-2 flex-wrap">
                            <span className={`text-sm font-semibold ${isDark ? 'text-fuchsia-100' : 'text-fuchsia-900'}`}>{g.articulo}</span>
                            <span className={`text-[11px] truncate max-w-[280px] ${isDark ? 'text-fuchsia-300/80' : 'text-fuchsia-700'}`}>
                              {formato} · {plaza}
                            </span>
                          </div>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${isDark ? 'bg-fuchsia-500/20 text-fuchsia-100' : 'bg-fuchsia-100 text-fuchsia-800'}`}>
                            {g.caras.length} circuito{g.caras.length === 1 ? '' : 's'} · {periodosUnicos.size || '?'} catorcena{periodosUnicos.size === 1 ? '' : 's'}
                          </span>
                        </div>
                        <div className="p-3 space-y-3">
                          {/* Jos 2026-12-01: enlace cliente a nivel carpeta.
                              Es el que les pasa el cliente; vive solo en
                              revisión/correcciones/aprobación. No va al
                              flujo de impresión/recepción. */}
                          <div>
                            <label className={labelCls}>
                              Enlace cliente (opcional)
                            </label>
                            <input
                              type="url"
                              className={inputCls}
                              value={carpeta.enlaceCliente}
                              onChange={e => actualizarEnlaceCliente(g.articulo, e.target.value)}
                              placeholder="Link del cliente (Drive, WeTransfer, etc.)"
                            />
                            <p className={`text-[10px] mt-1 ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>
                              Visible solo en revisión y correcciones. No se propaga a impresión/recepción. Si aún no tienes los artes, puedes mandar la solicitud solo con este enlace.
                            </p>
                          </div>

                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <label className={labelCls}>Arte(s){carpeta.enlaceCliente.trim() ? ' (opcional, ya hay enlace del cliente)' : ' *'}</label>
                              {carpeta.artes.length > 1 && (
                                <span className={`text-[11px] ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>
                                  {carpeta.artes.length} artes
                                </span>
                              )}
                            </div>
                            <div className="space-y-3">
                              {carpeta.artes.map((slot, idx) => (
                                <div
                                  key={slot.id}
                                  className={`rounded-lg border p-3 space-y-2 ${isDark ? 'bg-zinc-800/40 border-zinc-800' : 'bg-white border-gray-200'}`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className={`text-[11px] font-semibold ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>
                                      Arte {idx + 1}
                                    </span>
                                    {carpeta.artes.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() => quitarSlot(g.articulo, slot.id)}
                                        className={`inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded ${isDark ? 'text-zinc-400 hover:text-red-300 hover:bg-red-500/10' : 'text-gray-500 hover:text-red-700 hover:bg-red-50'}`}
                                        title="Quitar este arte"
                                      >
                                        <Trash2 className="h-3 w-3" /> Quitar
                                      </button>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <label
                                      className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium cursor-pointer border transition-colors ${
                                        isDark ? 'bg-zinc-900 border-zinc-700 text-zinc-200 hover:bg-zinc-800'
                                               : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                                      } ${slot.uploading ? 'opacity-60 cursor-not-allowed' : ''}`}
                                    >
                                      {slot.uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                                      {slot.uploading ? 'Subiendo...' : slot.url ? 'Cambiar archivo' : 'Subir archivo(s)'}
                                      <input
                                        type="file"
                                        multiple
                                        className="hidden"
                                        disabled={slot.uploading}
                                        onChange={e => {
                                          const files = Array.from(e.target.files || []);
                                          if (files.length) handleUploadFiles(g.articulo, slot.id, files);
                                          e.target.value = '';
                                        }}
                                      />
                                    </label>
                                    {slot.url && (
                                      <a href={slot.url} target="_blank" rel="noreferrer" className={`text-xs underline truncate max-w-[260px] inline-flex items-center gap-1 ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-700'}`} title={slot.file?.name || slot.url}>
                                        <FileImage className="h-3 w-3" />
                                        {slot.file?.name || 'archivo subido'}
                                      </a>
                                    )}
                                  </div>
                                  <div>
                                    <label className={labelCls}>Nombre del arte *</label>
                                    <input
                                      className={inputCls}
                                      value={slot.nombreArte}
                                      onChange={e => actualizarSlot(g.articulo, slot.id, { nombreArte: e.target.value })}
                                      placeholder="Ej. Arte v1 - versión CMYK"
                                    />
                                    {/* Jos 2026-12-17: aviso de que un arte con puro nombre sí se manda. */}
                                    {!slot.url && slot.nombreArte.trim() && (
                                      <p className={`text-[10px] mt-1 ${isDark ? 'text-amber-300/80' : 'text-amber-700'}`}>
                                        Sin archivo: se enviará como versión solo con el nombre{carpeta.enlaceCliente.trim() ? ' y el enlace del cliente' : ''}.
                                      </p>
                                    )}
                                  </div>
                                  {/* Jos 2026-12-17 (Asana 1216760439486661): formato opcional
                                      (digitales mixtos, p.ej. Parabús + Columna).
                                      Jos 2026-12-29: la referencia ya NO se adjunta al cargar el
                                      arte; Diseño la adjunta al aprobar o rechazar. */}
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <div>
                                      <label className={labelCls}>Formato (opcional)</label>
                                      <input
                                        className={inputCls}
                                        value={slot.formato}
                                        onChange={e => actualizarSlot(g.articulo, slot.id, { formato: e.target.value })}
                                        placeholder="Ej. Parabús + Columna"
                                      />
                                    </div>
                                  </div>
                                </div>
                              ))}
                              <button
                                type="button"
                                onClick={() => agregarSlot(g.articulo)}
                                className={`w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-dashed transition-colors ${isDark ? 'border-zinc-700 text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200' : 'border-gray-300 text-gray-500 hover:bg-gray-50 hover:text-gray-700'}`}
                              >
                                <Plus className="h-3 w-3" /> Agregar otro arte
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label className={labelCls}>Notas (opcional)</label>
                  <textarea className={`${inputCls} resize-none`} rows={3} value={notas} onChange={e => setNotas(e.target.value)} placeholder="Instrucciones para el proveedor, especificaciones de color, etc." />
                </div>

                {error && (
                  <div className={`text-xs flex items-center gap-2 px-3 py-2 rounded ${
                    isDark ? 'bg-red-500/10 border border-red-500/30 text-red-300' : 'bg-red-50 border border-red-200 text-red-700'
                  }`}>
                    <AlertCircle className="h-3 w-3 shrink-0" /> {error}
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-1 max-lg:landscape:py-2 max-lg:landscape:px-3">
                  <button
                    onClick={() => setActiveTab('pruebas')}
                    className={`px-4 py-2 rounded-lg text-sm font-medium border ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:bg-zinc-700' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={async () => {
                      setError(null);
                      if (carpetasAgrupadas.length === 0) { setError('Selecciona al menos un artículo'); return; }
                      if (subiendoAlguno) { setError('Espera a que terminen las subidas en curso'); return; }
                      // Jos 2026-12-01: construir payload de carpetas.
                      // Validar: cada carpeta debe tener al menos 1 arte (con
                      // archivo o solo con nombre) o el enlace del cliente.
                      // Enlace cliente opcional pero debe ser URL válida si viene.
                      const carpetasPayload: Array<{
                        nombre_articulo: string;
                        sc_ids: number[];
                        enlace_cliente: string | null;
                        artes: Array<{ archivo: string; nombre_arte: string; formato: string | null; referencia: string | null }>;
                      }> = [];
                      for (const g of carpetasAgrupadas) {
                        const c = carpetasForm[g.articulo];
                        if (!c) continue;
                        const enlace = c.enlaceCliente.trim();
                        if (enlace && !esUrlValido(enlace)) {
                          setError(`Carpeta ${g.articulo}: el enlace cliente no es válido (debe iniciar con http:// o https://)`);
                          return;
                        }
                        const artesOk: Array<{ archivo: string; nombre_arte: string; formato: string | null; referencia: string | null }> = [];
                        for (let i = 0; i < c.artes.length; i++) {
                          const s = c.artes[i];
                          const nombre = s.nombreArte.trim();
                          // Jos 2026-12-17 (ticket IMU 82501): un arte con puro
                          // nombre también cuenta como versión (antes se
                          // descartaba callado y IMU perdió 3 versiones por
                          // artículo). Va con archivo vacío y el back le pone
                          // el enlace del cliente de la carpeta. Solo se salta
                          // el slot totalmente vacío (sin archivo y sin nombre).
                          if (!s.url && !nombre) continue;
                          if (!nombre) {
                            setError(`Carpeta ${g.articulo}, arte ${i + 1}: el nombre del arte es requerido`);
                            return;
                          }
                          artesOk.push({ archivo: s.url || '', nombre_arte: nombre, formato: s.formato.trim() || null, referencia: null });
                        }
                        // Aylin/IMU 2026-12-15 (vía Jos): se puede mandar la
                        // solicitud solo con el enlace del cliente cuando aún
                        // no tienen los artes. El back crea una prueba "enlace".
                        if (artesOk.length === 0 && !enlace) {
                          setError(`Carpeta ${g.articulo}: sube al menos un arte o pon el enlace del cliente`);
                          return;
                        }
                        carpetasPayload.push({
                          nombre_articulo: g.articulo,
                          sc_ids: g.caras.map(c => c.id),
                          enlace_cliente: enlace || null,
                          artes: artesOk,
                        });
                      }
                      if (carpetasPayload.length === 0) {
                        setError('No hay carpetas con artes para enviar');
                        return;
                      }
                      try {
                        await createMutation.mutateAsync({
                          propuesta_id: propuestaId,
                          tipo: activeFlujo,
                          notas: notas.trim() || undefined,
                          carpetas: carpetasPayload,
                        });
                        setActiveTab('pruebas');
                      } catch {
                        // onError ya setea el error
                      }
                    }}
                    disabled={
                      createMutation.isPending ||
                      subiendoAlguno ||
                      carpetasAgrupadas.length === 0 ||
                      !Object.values(carpetasForm).some(c => c.enlaceCliente.trim() || c.artes.some(a => a.nombreArte.trim()))
                    }
                    className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium text-white bg-fuchsia-600 hover:bg-fuchsia-700 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {createMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    {createMutation.isPending ? 'Guardando...' : flujoLabels.solicitar}
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'nueva' && !puedeCrear && (
            <div className={`px-3 py-6 rounded-lg text-sm text-center ${isDark ? 'bg-zinc-800/60 border border-zinc-700 text-zinc-400' : 'bg-gray-50 border border-gray-200 text-gray-500'}`}>
              {flujoLabels.sinPermiso}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Pestana superior PC / RA (Jos 2026-10-23) ───────────────────────────
// Segmentada, no de linea inferior como TabButton. Sirve para dejar claro
// que es un cambio de FLUJO, no de vista dentro del mismo flujo.
function FlujoButton({ active, onClick, isDark, label, badge }: {
  active: boolean;
  onClick: () => void;
  isDark: boolean;
  label: string;
  badge?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
        active
          ? (isDark ? 'bg-fuchsia-500/25 text-fuchsia-100 shadow-sm' : 'bg-white text-fuchsia-700 shadow-sm border border-fuchsia-200')
          : (isDark ? 'text-zinc-400 hover:text-zinc-200' : 'text-gray-500 hover:text-gray-800')
      }`}
    >
      {label}
      {typeof badge === 'number' && badge > 0 && (
        <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
          active
            ? (isDark ? 'bg-fuchsia-500/30 text-fuchsia-100' : 'bg-fuchsia-100 text-fuchsia-700')
            : (isDark ? 'bg-zinc-800 text-zinc-400' : 'bg-gray-100 text-gray-600')
        }`}>
          {badge}
        </span>
      )}
    </button>
  );
}

// ─── Boton de tab reutilizable (#252) ───────────────────────────────────
function TabButton({ active, onClick, isDark, icon, label, badge }: {
  active: boolean;
  onClick: () => void;
  isDark: boolean;
  icon: React.ReactNode;
  label: string;
  badge?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex items-center gap-1.5 px-3 py-2 text-sm font-medium transition-colors border-b-2 -mb-px ${
        active
          ? (isDark ? 'border-fuchsia-400 text-fuchsia-200' : 'border-fuchsia-600 text-fuchsia-700')
          : (isDark ? 'border-transparent text-zinc-400 hover:text-zinc-200' : 'border-transparent text-gray-500 hover:text-gray-800')
      }`}
    >
      {icon}
      {label}
      {typeof badge === 'number' && badge > 0 && (
        <span className={`ml-0.5 text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
          active
            ? (isDark ? 'bg-fuchsia-500/20 text-fuchsia-200' : 'bg-fuchsia-100 text-fuchsia-700')
            : (isDark ? 'bg-zinc-800 text-zinc-400' : 'bg-gray-100 text-gray-600')
        }`}>
          {badge}
        </span>
      )}
    </button>
  );
}

// ─── Card individual de una prueba de color ─────────────────────────────
// Rediseño #252: jerarquia clara entre "la prueba" (arte) y "la tarea
// asociada" (revision asignada). Mejor contraste en metadata y notas.
function PruebaCard({
  prueba,
  cara,
  catorcenas,
  isDark,
  puedeGestionar,
  puedeCrear,
  puedeRevisar,
  isUpdating,
  onDelete,
  totalVersiones,
  initialTareaId,
  onInitialTareaIdConsumed,
}: {
  prueba: PruebaColor;
  cara: SolicitudCara | null;
  // Catálogo de catorcenas, para mostrar la del circuito.
  catorcenas: Catorcena[];
  isDark: boolean;
  puedeGestionar: boolean;
  puedeCrear: boolean;
  puedeRevisar: boolean;
  isUpdating: boolean;
  onDelete: () => void;
  // Jos 2026-11-12: deep-link desde Notificaciones (pruebaColorTareaId).
  // Si la tarea existe en esta prueba se abre su modal automático.
  initialTareaId?: number;
  // Akary 2026-11-13: callback al padre PruebasColorModal cuando se auto-abre
  // el submodal, para que el padre marque ese id como consumido y no se
  // vuelva a abrir al remontar (bug cambio de tab + crear nueva solicitud).
  onInitialTareaIdConsumed?: (id: number) => void;
  // Jos 2026-10-23: total de versiones vivas de este arte en el circuito.
  // Permite pintar "v2 de 3" para dar contexto al revisor.
  totalVersiones?: number;
}) {
  // Jos 2026-11-24: botón para bajar en un ZIP todos los artes adjuntados en
  // las tareas de la prueba. Usa el mismo queryKey que TareasAsociadasSection
  // para reutilizar el cache de react-query (sin doble fetch).
  const tareasArtesQuery = useQuery({
    queryKey: ['pruebas-color', 'tareas', prueba.id],
    queryFn: () => pruebasColorService.listarTareas(prueba.id),
    staleTime: 10_000,
  });
  const [descargandoZip, setDescargandoZip] = useState(false);
  const handleDescargarZip = async () => {
    if (descargandoZip) return;
    try {
      setDescargandoZip(true);
      const tareas = tareasArtesQuery.data || [];
      await pruebasColorService.descargarArtesZip(prueba, tareas);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error al descargar ZIP de artes');
    } finally {
      setDescargandoZip(false);
    }
  };
  const estatusStyle: Record<EstatusPruebaColor, string> = {
    solicitada: isDark ? 'bg-amber-500/15 text-amber-200 border-amber-500/40' : 'bg-amber-50 text-amber-800 border-amber-300',
    revision_artes: isDark ? 'bg-amber-500/15 text-amber-200 border-amber-500/40' : 'bg-amber-50 text-amber-800 border-amber-300',
    arte_aprobado: isDark ? 'bg-cyan-500/15 text-cyan-200 border-cyan-500/40' : 'bg-cyan-50 text-cyan-800 border-cyan-300',
    enviada_proveedor: isDark ? 'bg-blue-500/15 text-blue-200 border-blue-500/40' : 'bg-blue-50 text-blue-800 border-blue-300',
    aprobada: isDark ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40' : 'bg-emerald-50 text-emerald-800 border-emerald-300',
    rechazada: isDark ? 'bg-red-500/15 text-red-200 border-red-500/40' : 'bg-red-50 text-red-800 border-red-300',
  };
  // [Fix #258] Las transiciones de estatus (Aprobar/Rechazar directo) se
  // quitan del modal; viven en la tarea abierta.

  return (
    <div className={`rounded-lg border overflow-hidden ${isDark ? 'bg-zinc-800/50 border-zinc-700' : 'bg-white border-gray-200'}`}>
      {/* Header: version + estatus + nombre + eliminar */}
      <div className={`px-3 py-2.5 flex items-start justify-between gap-3 border-b ${isDark ? 'border-zinc-800 bg-zinc-900/40' : 'border-gray-100 bg-gray-50/60'}`}>
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className={`text-[11px] px-1.5 py-0.5 rounded font-bold ${isDark ? 'bg-fuchsia-500/20 text-fuchsia-200' : 'bg-fuchsia-100 text-fuchsia-700'}`}>
            v{prueba.version}{totalVersiones && totalVersiones > 1 ? ` de ${totalVersiones}` : ''}
          </span>
          <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${estatusStyle[prueba.estatus]}`}>
            {ESTATUS_LABEL[prueba.estatus]}
          </span>
          <span className={`text-sm font-semibold truncate ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>
            {prueba.nombre_arte || `Prueba #${prueba.id}`}
          </span>
          {prueba.formato && (
            <span className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${isDark ? 'border-zinc-700 text-zinc-300' : 'border-gray-300 text-gray-600'}`} title="Formato">{prueba.formato}</span>
          )}
          {prueba.referencia && (
            <a href={prueba.referencia} target="_blank" rel="noreferrer" className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${isDark ? 'text-amber-300 border-amber-500/40 hover:bg-amber-500/10' : 'text-amber-700 border-amber-300 hover:bg-amber-50'}`} title="Referencia adjunta">Ref.</a>
          )}
        </div>
        {puedeGestionar && (
          <button
            onClick={onDelete}
            disabled={isUpdating}
            className={`shrink-0 p-1 rounded transition-colors ${isDark ? 'text-zinc-500 hover:text-red-300 hover:bg-red-500/10' : 'text-gray-400 hover:text-red-600 hover:bg-red-50'} disabled:opacity-50`}
            title="Eliminar"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Cuerpo: metadata + notas + acciones del arte */}
      <div className="px-3 py-2.5 space-y-2">
        {/* Jos 2026-10-23: info completa del circuito para que el revisor
            no tenga que ir a propuestas a verificar que esta aprobando. */}
        {cara && (() => {
          const periodo = formatPeriodo(cara.inicio_periodo, cara.fin_periodo);
          const items: Array<[string, string, string?]> = [];
          // Jos 2026-11-27: "Plaza" es el campo `plaza` del circuito
          // (ej. "CIUDAD DE MÉXICO"), NO la ciudad ni el estado. Fallback
          // por si algún circuito viejo no lo trae.
          const plazaRaw = (cara.plaza || cara.estados || cara.ciudad || '').trim();
          if (plazaRaw) {
            const partes = plazaRaw.split(',').map(s => s.trim()).filter(Boolean);
            const plazaCorta = partes.length > 1
              ? `${partes[0]} + ${partes.length - 1} más`
              : plazaRaw;
            items.push(['Plaza', plazaCorta, plazaRaw]);
          }
          if (cara.formato) items.push(['Formato', cara.formato]);
          // Akary 2026-12-03: número de catorcena ("14 / 2026"); las fechas quedan
          // en el tooltip, y como respaldo si la catorcena no está en el catálogo.
          const catorcena = etiquetaCatorcena(cara.inicio_periodo, cara.fin_periodo, catorcenas);
          if (catorcena) items.push(['Catorcena', catorcena.replace(/Cat /g, ''), periodo || undefined]);
          else if (periodo) items.push(['Catorcena', periodo]);
          if (items.length === 0) return null;
          return (
            <div className={`text-[11px] flex flex-wrap gap-x-3 gap-y-1 rounded-md px-2 py-1.5 ${isDark ? 'bg-zinc-900/50 border border-zinc-800' : 'bg-gray-50 border border-gray-200'}`}>
              {items.map(([k, v, title]) => (
                <span key={k} className={isDark ? 'text-zinc-400' : 'text-gray-600'} title={title}>
                  <span className={isDark ? 'text-zinc-500' : 'text-gray-500'}>{k}:</span>{' '}
                  <span className={`font-medium ${isDark ? 'text-zinc-200' : 'text-gray-800'}`}>{v}</span>
                </span>
              ))}
            </div>
          );
        })()}

        <div className={`text-[11px] ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>
          Solicitada por <span className={isDark ? 'text-zinc-200' : 'text-gray-800'}>{prueba.created_by_nombre}</span> · {formatDate(prueba.created_at)}
        </div>

        {prueba.notas && (
          <div className={`text-xs rounded-md px-2.5 py-1.5 whitespace-pre-wrap ${isDark ? 'bg-zinc-900/60 text-zinc-200 border border-zinc-800' : 'bg-gray-50 text-gray-700 border border-gray-200'}`}>
            {prueba.notas}
          </div>
        )}

        {/* [Fix #258] Jos: las acciones aprobar/rechazar NO deben estar como
            botones directos aqui. Deben ser herramientas de la tarea abierta.
            En el modal solo mostramos "Ver arte" + estatus visual (ya pintado
            en el header de la card). */}
        <div className="flex items-center gap-2 flex-wrap pt-0.5">
          {prueba.archivo && (
            <a href={prueba.archivo} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded border transition-colors ${isDark ? 'text-fuchsia-300 border-fuchsia-500/40 hover:bg-fuchsia-500/10' : 'text-fuchsia-700 border-fuchsia-300 hover:bg-fuchsia-50'}`}>
              <FileImage className="h-3 w-3" /> Ver arte
            </a>
          )}
          {/* Jos 2026-11-30: botón de descarga INDIVIDUAL del arte de esta
              prueba. Es independiente del estado del flujo (pendiente /
              aprobado / rechazado) — solo requiere que haya archivo. Sirve
              para que Diseño o el analista baje la versión actual sin pasar
              por el ZIP masivo. */}
          {prueba.archivo && (
            <a
              href={prueba.archivo}
              download={prueba.nombre_arte || `prueba-${prueba.id}-v${prueba.version}`}
              target="_blank"
              rel="noreferrer"
              className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded border transition-colors ${isDark ? 'text-indigo-300 border-indigo-500/40 hover:bg-indigo-500/10' : 'text-indigo-700 border-indigo-300 hover:bg-indigo-50'}`}
              title="Descargar este arte"
            >
              <Download className="h-3 w-3" /> Descargar arte
            </a>
          )}
          {prueba.enlace_externo && (
            <a href={prueba.enlace_externo} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded border transition-colors ${isDark ? 'text-cyan-300 border-cyan-500/40 hover:bg-cyan-500/10' : 'text-cyan-700 border-cyan-300 hover:bg-cyan-50'}`}>
              <ExternalLink className="h-3 w-3" /> Abrir link
            </a>
          )}
          {/* Jos 2026-11-30: Descarga en ZIP SOLO de los artes aprobados
              (arte principal si la prueba quedó aprobada + adjuntos de las
              resoluciones de aprobación de cada tarea). Excluye rechazos y
              correcciones. */}
          <button
            type="button"
            onClick={handleDescargarZip}
            disabled={descargandoZip || tareasArtesQuery.isLoading}
            className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded border transition-colors ${isDark ? 'text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/10' : 'text-emerald-700 border-emerald-300 hover:bg-emerald-50'} disabled:opacity-50`}
            title="Descargar los artes aprobados de esta prueba en un ZIP"
          >
            {descargandoZip ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
            {descargandoZip ? 'Preparando ZIP...' : 'Descargar aprobados (ZIP)'}
          </button>
        </div>
      </div>

      {/* Tareas asociadas: Revisión de artes + Seguimiento Prueba de color.
          Feedback Jos 2026-10-02: se consumen desde este modal para que el
          analista no tenga que ir al módulo de Tareas mientras la prueba
          vive en una propuesta. Al avanzar a campaña, estas mismas tareas
          se sincronizan al gestor de artes vía campania_id. */}
      <TareasAsociadasSection
        prueba={prueba}
        cara={cara}
        isDark={isDark}
        puedeGestionar={puedeGestionar}
        puedeCrear={puedeCrear}
        puedeRevisar={puedeRevisar}
        initialTareaId={initialTareaId}
        onInitialTareaIdConsumed={onInitialTareaIdConsumed}
      />
    </div>
  );
}

// Badge resumen de un lote de artes (cuántos pendientes / aprobados /
// rechazados). Lo comparten la card de lote por circuito (PruebaBatchCard) y
// la de solicitud (SolicitudCarpetasCard).
function badgeResumenArtes(pruebas: PruebaColor[], isDark: boolean): { label: string; cls: string } {
  const total = pruebas.length;
  let aprobadas = 0, rechazadas = 0, pendientes = 0;
  for (const p of pruebas) {
    if (p.estatus === 'arte_aprobado' || p.estatus === 'aprobada' || p.estatus === 'enviada_proveedor') aprobadas++;
    else if (p.estatus === 'rechazada') rechazadas++;
    else pendientes++;
  }
  if (pendientes === total) {
    return { label: `Pendiente de revisión (${total})`, cls: isDark ? 'bg-amber-500/15 text-amber-200 border-amber-500/40' : 'bg-amber-50 text-amber-800 border-amber-300' };
  }
  if (aprobadas === total) {
    // Jos 2026-11-30: label unificado "Aprobado" (masculino) en los 3 flujos.
    return { label: total === 1 ? 'Aprobado' : `Todos aprobados (${total})`, cls: isDark ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40' : 'bg-emerald-50 text-emerald-800 border-emerald-300' };
  }
  if (rechazadas === total) {
    return { label: total === 1 ? 'Rechazado' : `Todos rechazados (${total})`, cls: isDark ? 'bg-red-500/15 text-red-200 border-red-500/40' : 'bg-red-50 text-red-800 border-red-300' };
  }
  const partes: string[] = [];
  if (aprobadas) partes.push(`${aprobadas} aprobado${aprobadas === 1 ? '' : 's'}`);
  if (rechazadas) partes.push(`${rechazadas} rechazado${rechazadas === 1 ? '' : 's'}`);
  if (pendientes) partes.push(`${pendientes} pendiente${pendientes === 1 ? '' : 's'}`);
  return { label: partes.join(' · '), cls: isDark ? 'bg-fuchsia-500/15 text-fuchsia-200 border-fuchsia-500/40' : 'bg-fuchsia-50 text-fuchsia-800 border-fuchsia-300' };
}

// Color del chip de estatus de un arte dentro de un lote.
function estiloEstatusArte(estatus: EstatusPruebaColor, isDark: boolean): string {
  if (estatus === 'arte_aprobado' || estatus === 'aprobada' || estatus === 'enviada_proveedor')
    return isDark ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40' : 'bg-emerald-50 text-emerald-800 border-emerald-300';
  if (estatus === 'rechazada')
    return isDark ? 'bg-red-500/15 text-red-200 border-red-500/40' : 'bg-red-50 text-red-800 border-red-300';
  return isDark ? 'bg-amber-500/15 text-amber-200 border-amber-500/40' : 'bg-amber-50 text-amber-800 border-amber-300';
}

// ─── Card de SOLICITUD del modelo de carpetas ───────────────────────────
// Akary 2026-12-03: una solicitud nueva crea N carpetas (una por artículo
// único) + UNA tarea de Revisión para todo. El listado agrupaba por circuito,
// así que una sola solicitud salía partida en N acordeones con la misma tarea
// repetida dentro de cada uno. Esta card pinta la solicitud completa: una
// sección por artículo (todos sus circuitos + sus artes) y UNA sola lista de
// tareas.
function SolicitudCarpetasCard({
  secciones,
  pruebas,
  caras,
  catorcenas,
  isDark,
  puedeGestionar,
  puedeCrear,
  puedeRevisar,
  isUpdating,
  onDelete,
  initialTareaId,
  onInitialTareaIdConsumed,
}: {
  secciones: SeccionCarpeta[];
  // Todas las pruebas de la solicitud, en el orden de las secciones (N >= 1).
  pruebas: PruebaColor[];
  // Circuitos de la propuesta, para resolver el detalle de cada sc_id.
  caras: SolicitudCara[];
  // Catálogo de catorcenas, para etiquetar cada circuito con la suya.
  catorcenas: Catorcena[];
  isDark: boolean;
  puedeGestionar: boolean;
  puedeCrear: boolean;
  puedeRevisar: boolean;
  isUpdating: boolean;
  onDelete: (pruebaId: number) => void;
  initialTareaId?: number;
  onInitialTareaIdConsumed?: (id: number) => void;
}) {
  // Representante de la solicitud: TareasAsociadasSection carga las tareas con
  // su id y el back devuelve las de TODAS las pruebas que comparten su
  // tarea_revision_id, es decir, las de la solicitud completa.
  const representante = pruebas[0];
  const carasPorId = useMemo(() => {
    const m = new Map<number, SolicitudCara>();
    for (const c of caras) m.set(c.id, c);
    return m;
  }, [caras]);
  const caraDe = (p: PruebaColor): SolicitudCara | null => carasPorId.get(p.sc_id) || null;

  // Mismo queryKey que TareasAsociadasSection: reutiliza el cache de
  // react-query (sin doble fetch) para el ZIP de aprobados de cada arte.
  const tareasArtesQuery = useQuery({
    queryKey: ['pruebas-color', 'tareas', representante.id],
    queryFn: () => pruebasColorService.listarTareas(representante.id),
    staleTime: 10_000,
  });
  const [descargandoZipId, setDescargandoZipId] = useState<number | null>(null);
  const handleDescargarZip = async (p: PruebaColor) => {
    if (descargandoZipId != null) return;
    try {
      setDescargandoZipId(p.id);
      // La query trae las tareas de TODA la solicitud. Al ZIP de un arte solo
      // van las que lo referencian; si no, cada arte bajaría también los artes
      // aprobados de los demás artículos (vienen en sus tareas de Seguimiento).
      const tareasDelArte = (tareasArtesQuery.data || []).filter(t => tareaIncluyePrueba(t, p.id));
      await pruebasColorService.descargarArtesZip(p, tareasDelArte);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error al descargar ZIP de artes');
    } finally {
      setDescargandoZipId(null);
    }
  };

  const estatusBadge = badgeResumenArtes(pruebas, isDark);

  return (
    <div className={`rounded-lg border overflow-hidden ${isDark ? 'bg-zinc-800/50 border-zinc-700' : 'bg-white border-gray-200'}`}>
      {/* Header: resumen de estatus + solicitante */}
      <div className={`px-3 py-2.5 flex items-center gap-2 flex-wrap border-b ${isDark ? 'border-zinc-800 bg-zinc-900/40' : 'border-gray-100 bg-gray-50/60'}`}>
        <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${estatusBadge.cls}`}>
          {estatusBadge.label}
        </span>
        <span className={`text-[11px] ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>
          Solicitado por <span className={isDark ? 'text-zinc-200' : 'text-gray-800'}>{representante.created_by_nombre}</span> · {formatDate(representante.created_at)}
        </span>
      </div>

      <div className="px-3 py-2.5 space-y-2">
        {representante.notas && (
          <div className={`text-xs rounded-md px-2.5 py-1.5 whitespace-pre-wrap ${isDark ? 'bg-zinc-900/60 text-zinc-200 border border-zinc-800' : 'bg-gray-50 text-gray-700 border border-gray-200'}`}>
            {representante.notas}
          </div>
        )}

        {/* Una sección por artículo (carpeta): sus circuitos y sus artes */}
        {secciones.map(s => {
          const circuitos = s.scIds
            .map(id => ({ id, cara: carasPorId.get(id) || null }))
            .sort((a, b) => (a.cara?.inicio_periodo || '').localeCompare(b.cara?.inicio_periodo || '') || (a.id - b.id));
          return (
            <div key={s.carpetaId} className={`rounded-md border overflow-hidden ${isDark ? 'border-zinc-800' : 'border-gray-200'}`}>
              <div className={`px-2.5 py-2 space-y-1.5 border-b ${isDark ? 'border-zinc-800 bg-zinc-900/50' : 'border-gray-200 bg-gray-50'}`}>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`text-xs font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>
                    {s.nombreArticulo}
                  </span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded ${isDark ? 'bg-zinc-800 text-zinc-400' : 'bg-gray-100 text-gray-600'}`}>
                    {s.pruebas.length} {s.pruebas.length === 1 ? 'arte' : 'artes'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {circuitos.map(({ id, cara }) => {
                    // Mismo criterio de "Plaza" que PruebaCard: campo plaza y,
                    // si falta, estados/ciudad acortado a "X + N más".
                    const plazaRaw = cara ? (cara.plaza || cara.estados || cara.ciudad || '').trim() : '';
                    const partesPlaza = plazaRaw.split(',').map(x => x.trim()).filter(Boolean);
                    const plazaCorta = partesPlaza.length > 1 ? `${partesPlaza[0]} + ${partesPlaza.length - 1} más` : plazaRaw;
                    // Akary 2026-12-03: se muestra la catorcena ("Cat 14 / 2026")
                    // y no el rango de fechas; las fechas quedan en el tooltip.
                    // Si la catorcena no se puede resolver, cae a las fechas.
                    const periodo = cara ? formatPeriodo(cara.inicio_periodo, cara.fin_periodo) : null;
                    const catorcena = cara ? etiquetaCatorcena(cara.inicio_periodo, cara.fin_periodo, catorcenas) : null;
                    const detalle = [cara?.formato, plazaCorta, catorcena || periodo].filter(Boolean).join(' · ');
                    return (
                      <span
                        key={id}
                        className={`inline-flex items-center gap-1 max-w-full text-[11px] rounded border px-1.5 py-0.5 ${isDark ? 'border-zinc-800 bg-zinc-900/60 text-zinc-400' : 'border-gray-200 bg-white text-gray-600'}`}
                        title={[plazaRaw, periodo].filter(Boolean).join(' · ') || undefined}
                      >
                        <span className={`shrink-0 font-medium ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-700'}`}>#{id}</span>
                        {detalle && <span className="truncate">{detalle}</span>}
                      </span>
                    );
                  })}
                </div>
              </div>
              <div className={`divide-y ${isDark ? 'divide-zinc-800' : 'divide-gray-200'}`}>
                {s.pruebas.map(p => (
                  <div key={p.id} className={`px-2.5 py-2 flex items-center gap-2 flex-wrap ${isDark ? 'bg-zinc-900/30' : 'bg-white'}`}>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold shrink-0 ${isDark ? 'bg-fuchsia-500/20 text-fuchsia-200' : 'bg-fuchsia-100 text-fuchsia-700'}`}>
                      v{p.version}
                    </span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold shrink-0 ${estiloEstatusArte(p.estatus, isDark)}`}>
                      {ESTATUS_LABEL[p.estatus]}
                    </span>
                    <span className={`text-xs font-medium truncate flex-1 min-w-[120px] ${isDark ? 'text-zinc-100' : 'text-gray-900'}`} title={p.nombre_arte || `Prueba #${p.id}`}>
                      {p.nombre_arte || `Prueba #${p.id}`}
                    </span>
                    {p.formato && (
                      <span className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${isDark ? 'border-zinc-700 text-zinc-300' : 'border-gray-300 text-gray-600'}`} title="Formato">{p.formato}</span>
                    )}
                    {p.referencia && (
                      <a href={p.referencia} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border shrink-0 ${isDark ? 'text-amber-300 border-amber-500/40 hover:bg-amber-500/10' : 'text-amber-700 border-amber-300 hover:bg-amber-50'}`} title="Referencia adjunta">Ref.</a>
                    )}
                    {p.archivo && (
                      <a href={p.archivo} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border shrink-0 ${isDark ? 'text-fuchsia-300 border-fuchsia-500/40 hover:bg-fuchsia-500/10' : 'text-fuchsia-700 border-fuchsia-300 hover:bg-fuchsia-50'}`}>
                        <FileImage className="h-3 w-3" /> Ver
                      </a>
                    )}
                    {p.archivo && (
                      <a
                        href={p.archivo}
                        download={p.nombre_arte || `prueba-${p.id}-v${p.version}`}
                        target="_blank"
                        rel="noreferrer"
                        className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border shrink-0 ${isDark ? 'text-indigo-300 border-indigo-500/40 hover:bg-indigo-500/10' : 'text-indigo-700 border-indigo-300 hover:bg-indigo-50'}`}
                        title="Descargar este arte"
                      >
                        <Download className="h-3 w-3" /> Descargar
                      </a>
                    )}
                    {p.enlace_externo && (
                      <a href={p.enlace_externo} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border shrink-0 ${isDark ? 'text-cyan-300 border-cyan-500/40 hover:bg-cyan-500/10' : 'text-cyan-700 border-cyan-300 hover:bg-cyan-50'}`}>
                        <ExternalLink className="h-3 w-3" /> Link
                      </a>
                    )}
                    {/* Mismo ZIP de aprobados que tenía la card individual
                        (PruebaCard), ahora por arte dentro de la solicitud. */}
                    <button
                      type="button"
                      onClick={() => handleDescargarZip(p)}
                      disabled={descargandoZipId != null || tareasArtesQuery.isLoading}
                      className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border shrink-0 transition-colors ${isDark ? 'text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/10' : 'text-emerald-700 border-emerald-300 hover:bg-emerald-50'} disabled:opacity-50`}
                      title="Descargar los artes aprobados de esta prueba en un ZIP"
                    >
                      {descargandoZipId === p.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                      {descargandoZipId === p.id ? 'Preparando...' : 'Aprobados (ZIP)'}
                    </button>
                    {puedeGestionar && (
                      <button
                        onClick={() => onDelete(p.id)}
                        disabled={isUpdating}
                        className={`shrink-0 p-1 rounded transition-colors ${isDark ? 'text-zinc-500 hover:text-red-300 hover:bg-red-500/10' : 'text-gray-400 hover:text-red-600 hover:bg-red-50'} disabled:opacity-50`}
                        title={`Eliminar v${p.version}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* UNA sola sección de tareas para toda la solicitud. Cada tarea se abre
          con el arte y el circuito al que pertenece (resolverCara), no con los
          del representante. */}
      <TareasAsociadasSection
        prueba={representante}
        cara={caraDe(representante)}
        isDark={isDark}
        puedeGestionar={puedeGestionar}
        puedeCrear={puedeCrear}
        puedeRevisar={puedeRevisar}
        initialTareaId={initialTareaId}
        onInitialTareaIdConsumed={onInitialTareaIdConsumed}
        pruebasHermanas={pruebas}
        titulo="Tareas de la solicitud"
        resolverCara={caraDe}
      />
    </div>
  );
}

// ─── Card AGRUPADA: N pruebas que comparten tarea de Revisión (batch) ───
// Jos 2026-11-27: antes se pintaba UNA card por cada prueba del batch, lo
// que dejaba v1/v2/... con la MISMA tarea de Revisión duplicada. Ahora las
// N pruebas se colapsan en una sola card con la lista de artes adentro y
// UNA sola sección de tareas asociadas (tareasAsociadasSection reutilizada).
function PruebaBatchCard({
  pruebas,
  cara,
  catorcenas,
  isDark,
  puedeGestionar,
  puedeCrear,
  puedeRevisar,
  isUpdating,
  onDelete,
  initialTareaId,
  onInitialTareaIdConsumed,
}: {
  pruebas: PruebaColor[]; // N > 1, mismo tarea_revision_id
  cara: SolicitudCara | null;
  // Catálogo de catorcenas, para mostrar la del circuito.
  catorcenas: Catorcena[];
  isDark: boolean;
  puedeGestionar: boolean;
  puedeCrear: boolean;
  puedeRevisar: boolean;
  isUpdating: boolean;
  onDelete: (pruebaId: number) => void;
  initialTareaId?: number;
  onInitialTareaIdConsumed?: (id: number) => void;
}) {
  // Representante del batch (usado para TareasAsociadasSection — carga las
  // tareas via listarTareas(pruebaId) que ya detecta pruebaColorIds array).
  const representante = pruebas[0];
  const totalArtes = pruebas.length;

  // Resumen de estatus del batch para el badge principal.
  const estatusBadge = badgeResumenArtes(pruebas, isDark);

  return (
    <div className={`rounded-lg border overflow-hidden ${isDark ? 'bg-zinc-800/50 border-zinc-700' : 'bg-white border-gray-200'}`}>
      {/* Header batch: badge resumen + total artes + info solicitante */}
      <div className={`px-3 py-2.5 flex items-start justify-between gap-3 border-b ${isDark ? 'border-zinc-800 bg-zinc-900/40' : 'border-gray-100 bg-gray-50/60'}`}>
        <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
          <span className={`text-[11px] px-1.5 py-0.5 rounded font-bold ${isDark ? 'bg-fuchsia-500/20 text-fuchsia-200' : 'bg-fuchsia-100 text-fuchsia-700'}`}>
            Lote de {totalArtes} artes
          </span>
          <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${estatusBadge.cls}`}>
            {estatusBadge.label}
          </span>
        </div>
      </div>

      <div className="px-3 py-2.5 space-y-2">
        {/* Info del circuito */}
        {cara && (() => {
          const periodo = formatPeriodo(cara.inicio_periodo, cara.fin_periodo);
          const items: Array<[string, string, string?]> = [];
          // Jos 2026-11-27: "Plaza" es el campo `plaza` del circuito (ej.
          // "CIUDAD DE MÉXICO"), que viene del inventario — NO la ciudad ni
          // los estados. Si el endpoint no lo trae, no mostramos nada en
          // Plaza (preferible al listado de 20+ municipios anterior).
          const plazaRaw = (cara.plaza || '').trim();
          if (plazaRaw) items.push(['Plaza', plazaRaw, plazaRaw]);
          if (cara.formato) items.push(['Formato', cara.formato]);
          // Akary 2026-12-03: número de catorcena ("14 / 2026"); las fechas quedan
          // en el tooltip, y como respaldo si la catorcena no está en el catálogo.
          const catorcena = etiquetaCatorcena(cara.inicio_periodo, cara.fin_periodo, catorcenas);
          if (catorcena) items.push(['Catorcena', catorcena.replace(/Cat /g, ''), periodo || undefined]);
          else if (periodo) items.push(['Catorcena', periodo]);
          if (items.length === 0) return null;
          return (
            <div className={`text-[11px] flex flex-wrap gap-x-3 gap-y-1 rounded-md px-2 py-1.5 ${isDark ? 'bg-zinc-900/50 border border-zinc-800' : 'bg-gray-50 border border-gray-200'}`}>
              {items.map(([k, v, title]) => (
                <span key={k} className={isDark ? 'text-zinc-400' : 'text-gray-600'} title={title}>
                  <span className={isDark ? 'text-zinc-500' : 'text-gray-500'}>{k}:</span>{' '}
                  <span className={`font-medium ${isDark ? 'text-zinc-200' : 'text-gray-800'}`}>{v}</span>
                </span>
              ))}
            </div>
          );
        })()}

        <div className={`text-[11px] ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>
          Solicitado por <span className={isDark ? 'text-zinc-200' : 'text-gray-800'}>{representante.created_by_nombre}</span> · {formatDate(representante.created_at)}
        </div>

        {representante.notas && (
          <div className={`text-xs rounded-md px-2.5 py-1.5 whitespace-pre-wrap ${isDark ? 'bg-zinc-900/60 text-zinc-200 border border-zinc-800' : 'bg-gray-50 text-gray-700 border border-gray-200'}`}>
            {representante.notas}
          </div>
        )}

        {/* Lista compacta de los N artes del batch */}
        <div className={`rounded-md border divide-y ${isDark ? 'border-zinc-800 divide-zinc-800' : 'border-gray-200 divide-gray-200'}`}>
          {pruebas.map(p => (
            <div key={p.id} className={`px-2.5 py-2 flex items-center gap-2 flex-wrap ${isDark ? 'bg-zinc-900/30' : 'bg-white'}`}>
              <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold shrink-0 ${isDark ? 'bg-fuchsia-500/20 text-fuchsia-200' : 'bg-fuchsia-100 text-fuchsia-700'}`}>
                v{p.version}
              </span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold shrink-0 ${estiloEstatusArte(p.estatus, isDark)}`}>
                {ESTATUS_LABEL[p.estatus]}
              </span>
              <span className={`text-xs font-medium truncate flex-1 min-w-[120px] ${isDark ? 'text-zinc-100' : 'text-gray-900'}`} title={p.nombre_arte || `Prueba #${p.id}`}>
                {p.nombre_arte || `Prueba #${p.id}`}
              </span>
              {p.formato && (
                <span className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${isDark ? 'border-zinc-700 text-zinc-300' : 'border-gray-300 text-gray-600'}`} title="Formato">{p.formato}</span>
              )}
              {p.referencia && (
                <a href={p.referencia} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border shrink-0 ${isDark ? 'text-amber-300 border-amber-500/40 hover:bg-amber-500/10' : 'text-amber-700 border-amber-300 hover:bg-amber-50'}`} title="Referencia adjunta">Ref.</a>
              )}
              {p.archivo && (
                <a href={p.archivo} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border shrink-0 ${isDark ? 'text-fuchsia-300 border-fuchsia-500/40 hover:bg-fuchsia-500/10' : 'text-fuchsia-700 border-fuchsia-300 hover:bg-fuchsia-50'}`}>
                  <FileImage className="h-3 w-3" /> Ver
                </a>
              )}
              {p.enlace_externo && (
                <a href={p.enlace_externo} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border shrink-0 ${isDark ? 'text-cyan-300 border-cyan-500/40 hover:bg-cyan-500/10' : 'text-cyan-700 border-cyan-300 hover:bg-cyan-50'}`}>
                  <ExternalLink className="h-3 w-3" /> Link
                </a>
              )}
              {puedeGestionar && (
                <button
                  onClick={() => onDelete(p.id)}
                  disabled={isUpdating}
                  className={`shrink-0 p-1 rounded transition-colors ${isDark ? 'text-zinc-500 hover:text-red-300 hover:bg-red-500/10' : 'text-gray-400 hover:text-red-600 hover:bg-red-50'} disabled:opacity-50`}
                  title={`Eliminar v${p.version}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* UNA sola sección de tareas asociadas para todo el batch (la query
          usa el id del representante, pero el back filtra también por
          contenido.pruebaColorIds, así que siempre devuelve la tarea batch). */}
      <TareasAsociadasSection
        prueba={representante}
        cara={cara}
        isDark={isDark}
        puedeGestionar={puedeGestionar}
        puedeCrear={puedeCrear}
        puedeRevisar={puedeRevisar}
        initialTareaId={initialTareaId}
        onInitialTareaIdConsumed={onInitialTareaIdConsumed}
        pruebasHermanas={pruebas}
      />
    </div>
  );
}

// ─── Tareas asociadas a una prueba (Revisión + Seguimiento) ─────────────
// [Fix #258 — expand inline] Jos: las acciones aprobar/rechazar/finalizar
// Jos 2026-11-27: estatus terminal = tarea cerrada (ya no activa). Se usa
// para los flags "ya tiene Impresión/Recepción" de modo que solo cuente
// cuando hay una abierta aún; una tarea Finalizada no bloquea crear otra.
function esEstatusTerminal(estatus: string | null | undefined): boolean {
  const s = (estatus || '').toLowerCase();
  return ['atendido', 'rechazado', 'finalizada', 'finalizado', 'cerrada', 'cerrado'].includes(s);
}

// Jos 2026-11-27: helper para saber si una tarea (Impresión / Recepción /
// cualquier tipo) referencia a una prueba específica en su contenido JSON.
// Soporta ambos formatos: `pruebaColorId` singular y `pruebaColorIds` array
// (batch). Si no hay contenido asume que sí aplica por compatibilidad.
function tareaReferenciaA(
  tarea: TareaAsociadaPruebaColor,
  pruebaId: number,
  tipo: string,
): boolean {
  if (tarea.tipo !== tipo) return false;
  return tareaIncluyePrueba(tarea, pruebaId);
}

// Igual que tareaReferenciaA pero sin filtrar por tipo de tarea.
function tareaIncluyePrueba(tarea: TareaAsociadaPruebaColor, pruebaId: number): boolean {
  if (!tarea.contenido) return true;
  try {
    const c = JSON.parse(tarea.contenido);
    const ids: number[] = [];
    if (Array.isArray(c.pruebaColorIds)) {
      for (const v of c.pruebaColorIds) {
        const n = Number(v);
        if (Number.isFinite(n)) ids.push(n);
      }
    }
    const single = Number(c.pruebaColorId);
    if (Number.isFinite(single)) ids.push(single);
    if (ids.length === 0) return true;
    return ids.includes(pruebaId);
  } catch { return true; }
}

// Akary 2026-12-03: ids de las pruebas a las que apunta el contenido de una
// tarea: `pruebaColorId` (singular) y `pruebaColorIds` (tareas agrupadas: lotes
// y tareas por carpeta, que no traen el singular). Acepta el contenido como
// texto JSON o ya parseado; devuelve [] si no se puede leer.
function idsPruebaDeContenido(contenido: unknown): number[] {
  let c: { pruebaColorId?: unknown; pruebaColorIds?: unknown } | null = null;
  try {
    c = typeof contenido === 'string' ? JSON.parse(contenido) : (contenido as typeof c);
  } catch { return []; }
  if (!c || typeof c !== 'object') return [];
  const ids: number[] = [];
  const agregar = (v: unknown) => {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0 && !ids.includes(n)) ids.push(n);
  };
  if (c.pruebaColorId != null) agregar(c.pruebaColorId);
  if (Array.isArray(c.pruebaColorIds)) c.pruebaColorIds.forEach(agregar);
  return ids;
}

// NO deben ser botones directos del modal; deben vivir dentro de la "tarea
// abierta". Implementacion: cada tarea es clickeable y al expandirla aparece
// el panel con las acciones (resolver). El estado colapsado solo muestra el
// estatus visual + lista de asignados.
function TareasAsociadasSection({
  prueba,
  cara,
  isDark,
  puedeGestionar,
  puedeCrear,
  puedeRevisar,
  initialTareaId,
  onInitialTareaIdConsumed,
  pruebasHermanas,
  titulo,
  resolverCara,
}: {
  prueba: PruebaColor;
  cara: SolicitudCara | null;
  isDark: boolean;
  puedeGestionar: boolean;
  puedeCrear: boolean;
  puedeRevisar: boolean;
  initialTareaId?: number;
  onInitialTareaIdConsumed?: (id: number) => void;
  // Jos 2026-11-27: pruebas del mismo batch (si aplica) — para mostrar en
  // cada tarea del drawer a cuál arte específico corresponde (v4, v3, etc.).
  pruebasHermanas?: PruebaColor[];
  // Akary 2026-12-03: título de la sección. La card de solicitud junta varias
  // carpetas y muestra "Tareas de la solicitud"; por defecto "Tareas de la prueba".
  titulo?: string;
  // Akary 2026-12-03: en una solicitud multi-carpeta cada arte vive en el
  // circuito de su artículo. Si viene, la tarea se abre con el circuito del
  // arte al que pertenece en vez del circuito fijo `cara`.
  resolverCara?: (p: PruebaColor) => SolicitudCara | null;
}) {
  const pruebaId = prueba.id;
  const queryClient = useQueryClient();
  // [Fix #258 — modal dentro de modal] Jos: al clickear una tarea pendiente,
  // debe abrirse OTRO modal (overlay por encima del principal) con las
  // acciones de aprobar/rechazar/finalizar. El modal principal de prueba de
  // color NO tiene esas acciones directamente — solo las presenta cuando el
  // usuario explícitamente "abre" la tarea.
  // Jos 2026-11-12: initialTareaId (deep-link desde Mis Tareas) consumido
  // UNA sola vez via useRef para evitar re-apertura al cambiar de tab o
  // crear otra solicitud (bug Akary "cada que pico tareas abre recepción").
  // El ref se resetea cuando initialTareaId vuelve a undefined (modal se
  // cerró y el padre limpia el state), así el siguiente deep-link sí abre.
  // One-shot: consumir el initialTareaId cada vez que cambia su valor
  // (incluido el salto de 282087 → 282092). Se resetea cuando vuelve a null.
  const consumedInitialTareaIdRef = useRef<number | null>(null);
  const [openTareaId, setOpenTareaId] = useState<number | null>(null);
  const tareasQuery = useQuery({
    queryKey: ['pruebas-color', 'tareas', pruebaId],
    queryFn: () => pruebasColorService.listarTareas(pruebaId),
    staleTime: 10_000,
  });

  // Jos 2026-12-08: auto-abrir el submodal cuando llega un deep-link
  // (initialTareaId). SOLO el TareasAsociadasSection cuya lista de tareas
  // CONTIENE realmente la tarea la consume; el resto no la marca como
  // consumida. Sin esto, cualquier otra prueba de la propuesta "consumia"
  // el id (porque su useEffect corria con solo [initialTareaId]) y la
  // prueba correcta ya recibia undefined, dejando el submodal sin abrir.
  useEffect(() => {
    if (initialTareaId == null) {
      consumedInitialTareaIdRef.current = null;
      return;
    }
    if (consumedInitialTareaIdRef.current === initialTareaId) return;
    const tareas = tareasQuery.data;
    if (!tareas) return;
    if (!tareas.some(t => t.id === initialTareaId)) return;
    consumedInitialTareaIdRef.current = initialTareaId;
    setOpenTareaId(initialTareaId);
    onInitialTareaIdConsumed?.(initialTareaId);
  }, [initialTareaId, tareasQuery.data]);

  const resolver = useMutation({
    mutationFn: ({ tareaId, accion, comentario, archivo_adjunto, enlace_adjunto, referencia_adjunto, pruebaIdObjetivo }: {
      tareaId: number;
      accion: AccionResolverTarea;
      comentario?: string;
      archivo_adjunto?: string | null;
      enlace_adjunto?: string | null;
      // Jos 2026-12-29 (Asana 1216760439486661): referencia aparte del reemplazo.
      referencia_adjunto?: string | null;
      // Jos 2026-11-24: cuando la tarea agrupa N pruebas, apunta a cuál
      // se está resolviendo. En individual queda undefined.
      // Jos 2026-11-27: también sirve cuando la tarea es de una prueba
      // hermana distinta del representante del batch — el path y el body
      // se construyen con el objetivo para que el back valide correcto.
    pruebaIdObjetivo?: number;
    }) => pruebasColorService.resolverTarea(pruebaIdObjetivo ?? pruebaId, tareaId, accion, comentario, { archivo_adjunto, enlace_adjunto, referencia_adjunto }, pruebaIdObjetivo),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['pruebas-color', 'tareas', pruebaId] });
      queryClient.invalidateQueries({ queryKey: ['pruebas-color'] });
      // Jos 2026-12-29 (tickets Diseño 671/673): el listado de Mis Tareas /
      // Notificaciones seguía mostrando la revisión como Pendiente hasta
      // recargar; se refresca junto con las pruebas.
      queryClient.invalidateQueries({ queryKey: ['notificaciones'] });
      queryClient.invalidateQueries({ queryKey: ['notificaciones-stats'] });
      // Jos 2026-11-24: en batch no cerramos el modal automaticamente —
      // quedan más artes por resolver. El modal se cierra cuando el
      // usuario quiere, o cuando ya todas están resueltas y la tarea pasa
      // a Atendido/Rechazado.
      if (!variables.pruebaIdObjetivo) setOpenTareaId(null);
    },
    onError: (e: Error) => alert(e.message),
  });

  const tareas = tareasQuery.data || [];
  const tareaAbierta = tareas.find(t => t.id === openTareaId) || null;

  // Jos 2026-11-24: detectar si la tarea abierta agrupa N pruebas (batch).
  // Si sí, cargamos las N pruebas de la propuesta y filtramos por los ids
  // del contenido JSON para pasarlas al AtenderRevisionBatchModal.
  const contenidoBatch = useMemo(() => {
    if (!tareaAbierta || !tareaAbierta.contenido) return null;
    // Jos 2026-11-27: el modal batch (AtenderRevisionBatchModal) solo
    // aplica a tareas tipo 'Revisión de artes' (donde Diseño
    // aprueba/rechaza cada arte). Para 'Corrección' y 'Seguimiento'
    // agrupadas, el AtenderTareaModal normal ya pinta la lista de N
    // artes con su propia UI (aviso rechazo/seguimiento).
    if (tareaAbierta.tipo !== 'Revisión de artes') return null;
    try {
      const c = JSON.parse(tareaAbierta.contenido);
      const ids = Array.isArray(c.pruebaColorIds)
        ? (c.pruebaColorIds as unknown[]).map(v => Number(v)).filter(n => Number.isFinite(n) && n > 0)
        : null;
      // Jos 2026-12-15: las tareas del modelo de carpetas (esMultiCarpeta)
      // abren SIEMPRE en el modal batch aunque traigan un solo arte: es el
      // que pinta enlace cliente/interno por artículo, el "Link" de un arte
      // sin archivo y la nota de la corrección. Con 1 arte caía al modal
      // individual y Diseño no veía ni el enlace del cliente.
      const esCarpetas = !!c.esMultiCarpeta || prueba.carpeta_id != null;
      const idSingular = Number(c.pruebaColorId);
      const idsFinal: number[] | null = ids && ids.length > 0
        ? ids
        : (esCarpetas && Number.isFinite(idSingular) && idSingular > 0 ? [idSingular] : null);
      if (!idsFinal || (idsFinal.length <= 1 && !esCarpetas)) return null;
      return { ids: idsFinal, propuestaId: Number(c.propuestaId) || prueba.propuesta_id };
    } catch { return null; }
  }, [tareaAbierta, prueba.propuesta_id]);

  const pruebasBatchQuery = useQuery({
    queryKey: ['pruebas-color', 'propuesta', contenidoBatch?.propuestaId, 'all-tipos'],
    queryFn: () => pruebasColorService.listar({ propuesta_id: contenidoBatch!.propuestaId }),
    staleTime: 10_000,
    enabled: !!contenidoBatch,
  });
  const pruebasDelBatch = useMemo<PruebaColor[]>(() => {
    if (!contenidoBatch || !pruebasBatchQuery.data) return [];
    const idSet = new Set(contenidoBatch.ids);
    return pruebasBatchQuery.data.filter(p => idSet.has(p.id));
  }, [contenidoBatch, pruebasBatchQuery.data]);
  // Jos 2026-10-12: la ultima tarea de Revision de artes (por id desc) es
  // la "activa"; si hay varias rechazadas, solo la mas reciente permite
  // reeditar. Las viejas son registro historico de rechazos anteriores.
  const idUltimaRevision = tareas
    .filter(t => t.tipo === 'Revisión de artes')
    .map(t => t.id)
    .sort((a, b) => b - a)[0];

  // Jos 2026-12-07: artes aprobados elegibles para Pedido de impresión.
  // Se detectan: Seguimientos Pendientes de la solicitud (no Revisión
  // Anticipada) cuyos artes aprobados AÚN no han sido enviados a imprimir.
  // Usados por el bloque "Pedido de impresión" que va afuera del modal.
  type ArteElegiblePedido = {
    prueba: PruebaColor;
    carpetaId: number | null;
    carpetaNombre: string | null;
    seguimientoTareaId: number;
  };
  const artesElegiblesPedido = useMemo((): ArteElegiblePedido[] => {
    // Jos 2026-12-07: el bloque "Pedido de impresion" SOLO aplica al flujo
    // de Prueba de Color. En Revision Anticipada no hay impresion, asi que
    // no debe aparecer el bloque ni los checkboxes.
    if (prueba.tipo === 'revision_anticipada') return [];
    // Jos 2026-12-07: solo los Seguimientos YA FINALIZADOS (Atendido) habilitan
    // sus artes para Pedido de impresion. Mientras esten Pendientes el asesor
    // esta validando con el cliente — los checkboxes no deben activarse hasta
    // que el Seguimiento se marque como Atendido manualmente.
    const atendidos = tareas.filter(t =>
      t.tipo === 'Seguimiento Prueba de color' &&
      ['atendido', 'finalizada', 'finalizado'].includes((t.estatus || '').toLowerCase())
    );
    if (atendidos.length === 0 || !pruebasHermanas) return [];
    // Jos 2026-12-07: excluir artes que ya tienen Impresion O Recepcion en
    // cualquier estatus (antes solo se excluian Impresiones activas, pero
    // al crear la Recepcion la Impresion quedaba Atendida y los artes
    // volvian a aparecer como elegibles). La Recepcion es terminal del
    // flujo, asi que un arte con Recepcion ya no debe volver a Pedido.
    const procesados = tareas.filter(t =>
      t.tipo === 'Impresión' || t.tipo === 'Recepción'
    );
    const yaConImpresion = new Set<number>();
    for (const imp of procesados) {
      if (!imp.contenido) continue;
      try {
        const c = JSON.parse(imp.contenido);
        if (Array.isArray(c?.pruebaColorIds)) {
          for (const id of c.pruebaColorIds) yaConImpresion.add(Number(id));
        } else if (typeof c?.pruebaColorId === 'number') {
          yaConImpresion.add(c.pruebaColorId);
        }
      } catch { /* ignore */ }
    }
    const result: ArteElegiblePedido[] = [];
    const seen = new Set<number>();
    for (const seg of atendidos) {
      if (!seg.contenido) continue;
      let c: {
        tipo?: string;
        pruebaColorIds?: unknown;
        pruebaColorId?: number;
        carpetas?: Array<{ id?: number; nombre?: string }>;
        carpetaId?: number;
        carpetaNombre?: string;
      };
      try { c = JSON.parse(seg.contenido); } catch { continue; }
      if (c.tipo === 'revision_anticipada') continue;
      const pruebaIds: number[] = Array.isArray(c.pruebaColorIds)
        ? (c.pruebaColorIds as unknown[]).map(v => Number(v)).filter(n => Number.isFinite(n) && n > 0)
        : (typeof c.pruebaColorId === 'number' ? [c.pruebaColorId] : []);
      const carpetasArr: Array<{ id: number; nombre: string }> = Array.isArray(c.carpetas)
        ? c.carpetas.filter(x => typeof x.id === 'number' && typeof x.nombre === 'string').map(x => ({ id: x.id as number, nombre: x.nombre as string }))
        : (typeof c.carpetaId === 'number' && typeof c.carpetaNombre === 'string' ? [{ id: c.carpetaId, nombre: c.carpetaNombre }] : []);
      for (const pid of pruebaIds) {
        if (seen.has(pid)) continue;
        if (yaConImpresion.has(pid)) continue;
        const p = pruebasHermanas.find(x => x.id === pid);
        if (!p) continue;
        const carpetaDeEste = (p.carpeta_id != null)
          ? (carpetasArr.find(cc => cc.id === p.carpeta_id) || null)
          : null;
        result.push({
          prueba: p,
          carpetaId: p.carpeta_id ?? null,
          carpetaNombre: carpetaDeEste?.nombre || null,
          seguimientoTareaId: seg.id,
        });
        seen.add(pid);
      }
    }
    return result;
  }, [tareas, pruebasHermanas]);
  const [selPedido, setSelPedido] = useState<Set<number>>(new Set());
  const [showPedidoAfuera, setShowPedidoAfuera] = useState(false);
  const togglePedidoArte = (pruebaId: number) => {
    setSelPedido(prev => {
      const next = new Set(prev);
      if (next.has(pruebaId)) next.delete(pruebaId);
      else next.add(pruebaId);
      return next;
    });
  };
  // Agrupar los elegibles por carpeta para pintar acordeones en la UI.
  const elegiblesPorCarpeta = useMemo(() => {
    const m = new Map<number | null, ArteElegiblePedido[]>();
    for (const e of artesElegiblesPedido) {
      const key = e.carpetaId;
      const arr = m.get(key) || [];
      arr.push(e);
      m.set(key, arr);
    }
    return m;
  }, [artesElegiblesPedido]);
  // Reset de selección si cambian los elegibles (por ejemplo tras crear pedido).
  useEffect(() => {
    setSelPedido(prev => {
      const vigentes = new Set(artesElegiblesPedido.map(e => e.prueba.id));
      const next = new Set<number>();
      for (const id of prev) if (vigentes.has(id)) next.add(id);
      return next;
    });
  }, [artesElegiblesPedido]);
  const pruebasAEnviar = useMemo(() => artesElegiblesPedido
    .filter(e => selPedido.has(e.prueba.id))
    .map(e => e.prueba), [artesElegiblesPedido, selPedido]);
  const seguimientosACerrar = useMemo(() => {
    const s = new Set<number>();
    for (const e of artesElegiblesPedido) if (selPedido.has(e.prueba.id)) s.add(e.seguimientoTareaId);
    return Array.from(s);
  }, [artesElegiblesPedido, selPedido]);

  if (tareasQuery.isLoading) {
    return (
      <div className={`px-3 py-2 border-t text-[11px] flex items-center gap-2 ${isDark ? 'border-zinc-800 text-zinc-400' : 'border-gray-200 text-gray-500'}`}>
        <Loader2 className="h-3 w-3 animate-spin" /> Cargando tareas...
      </div>
    );
  }

  if (tareas.length === 0) return null;

  const estadoColor = (estatus: string | null) => {
    if (!estatus) return isDark ? 'bg-zinc-700/60 text-zinc-200' : 'bg-gray-100 text-gray-700';
    const e = estatus.toLowerCase();
    if (e.includes('finaliz') || e.includes('atendid') || e.includes('aprob')) return isDark ? 'bg-emerald-500/20 text-emerald-200' : 'bg-emerald-100 text-emerald-800';
    if (e.includes('rechaz')) return isDark ? 'bg-red-500/20 text-red-200' : 'bg-red-100 text-red-800';
    return isDark ? 'bg-amber-500/20 text-amber-200' : 'bg-amber-100 text-amber-800';
  };

  return (
    <div className={`border-t ${isDark ? 'border-zinc-800 bg-zinc-900/30' : 'border-gray-200 bg-gray-50/50'}`}>
      {/* Jos 2026-12-07: bloque "Pedido de impresión" afuera del modal
          Seguimiento. Muestra los artes aprobados elegibles (de Seguimientos
          pendientes) agrupados por articulo con checkboxes. Al clickear el
          boton se abre el submodal con los artes marcados y se crea UNA
          sola tarea Impresion multi-arte. El boton del modal de Seguimiento
          se removio para que este sea el unico camino. */}
      {puedeCrear && artesElegiblesPedido.length > 0 && (
        <div className={`mx-3 mt-2 mb-2 rounded-lg border ${isDark ? 'bg-indigo-500/5 border-indigo-500/30' : 'bg-indigo-50/60 border-indigo-200'}`}>
          <div className={`px-3 py-2 border-b flex items-center justify-between gap-2 flex-wrap ${isDark ? 'border-indigo-500/20' : 'border-indigo-200'}`}>
            <div className={`text-[11px] font-semibold uppercase tracking-wide flex items-center gap-1.5 ${isDark ? 'text-indigo-200' : 'text-indigo-800'}`}>
              <Printer className="h-3 w-3" /> Pedido de impresión
              <span className={`text-[10px] font-medium normal-case ${isDark ? 'text-indigo-300/70' : 'text-indigo-700/80'}`}>
                · {artesElegiblesPedido.length} {artesElegiblesPedido.length === 1 ? 'arte aprobado' : 'artes aprobados'} listos
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSelPedido(new Set(artesElegiblesPedido.map(e => e.prueba.id)))}
                className={`text-[10px] font-medium px-2 py-0.5 rounded ${isDark ? 'text-indigo-200 hover:bg-indigo-500/10' : 'text-indigo-700 hover:bg-indigo-100'}`}
              >
                Seleccionar todos
              </button>
              <button
                type="button"
                onClick={() => setSelPedido(new Set())}
                disabled={selPedido.size === 0}
                className={`text-[10px] font-medium px-2 py-0.5 rounded disabled:opacity-40 ${isDark ? 'text-indigo-200 hover:bg-indigo-500/10' : 'text-indigo-700 hover:bg-indigo-100'}`}
              >
                Limpiar
              </button>
            </div>
          </div>
          <div className="px-3 py-2 space-y-2">
            {Array.from(elegiblesPorCarpeta.entries()).map(([carpetaId, arts]) => {
              const nombre = arts[0]?.carpetaNombre || (carpetaId == null ? 'Sin artículo' : `Artículo #${carpetaId}`);
              return (
                <div key={carpetaId ?? 'none'} className={`rounded-md border ${isDark ? 'bg-zinc-900/40 border-zinc-700' : 'bg-white border-gray-200'}`}>
                  <div className={`px-2.5 py-1.5 border-b text-[11px] font-semibold ${isDark ? 'border-zinc-700 text-zinc-100' : 'border-gray-200 text-gray-800'}`}>
                    {nombre} <span className={`text-[10px] font-normal ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>· {arts.length} {arts.length === 1 ? 'arte' : 'artes'}</span>
                  </div>
                  <div className="px-2.5 py-1.5 space-y-1">
                    {arts.map(e => {
                      const checked = selPedido.has(e.prueba.id);
                      const label = `v${e.prueba.version}${e.prueba.nombre_arte ? ` · ${e.prueba.nombre_arte}` : ''}`;
                      return (
                        <label key={e.prueba.id} className={`flex items-center gap-2 text-[11px] cursor-pointer rounded px-1.5 py-1 ${isDark ? 'hover:bg-zinc-800' : 'hover:bg-gray-50'}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePedidoArte(e.prueba.id)}
                            className="h-3.5 w-3.5 accent-indigo-500"
                          />
                          {e.prueba.archivo && (
                            <img src={e.prueba.archivo} alt="" className={`w-6 h-6 object-contain rounded border ${isDark ? 'border-zinc-700 bg-zinc-800' : 'border-gray-300 bg-gray-50'}`} />
                          )}
                          <span className={`flex-1 truncate ${isDark ? 'text-zinc-200' : 'text-gray-800'}`} title={label}>{label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          <div className={`px-3 py-2 border-t flex items-center justify-between gap-2 ${isDark ? 'border-indigo-500/20' : 'border-indigo-200'}`}>
            <div className={`text-[10px] ${isDark ? 'text-indigo-200/80' : 'text-indigo-800/80'}`}>
              {selPedido.size === 0
                ? 'Selecciona uno o varios artes para enviar a imprimir.'
                : `${selPedido.size} ${selPedido.size === 1 ? 'arte seleccionado' : 'artes seleccionados'}`}
            </div>
            <button
              type="button"
              onClick={() => setShowPedidoAfuera(true)}
              disabled={selPedido.size === 0 || !prueba.campania_id}
              title={!prueba.campania_id ? 'Disponible cuando la propuesta se apruebe como campaña' : undefined}
              className={`text-xs font-semibold px-3 py-1.5 rounded border inline-flex items-center gap-1 transition-colors ${isDark ? 'border-indigo-500/60 text-indigo-100 bg-indigo-500/20 hover:bg-indigo-500/30' : 'border-indigo-400 text-indigo-800 bg-indigo-50 hover:bg-indigo-100'} disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              <Printer className="h-3 w-3" /> Pedido de impresión
            </button>
          </div>
        </div>
      )}
      {showPedidoAfuera && prueba.campania_id && pruebasAEnviar.length > 0 && (
        <PedidoImpresionSubmodal
          prueba={pruebasAEnviar[0]}
          pruebasBatch={pruebasAEnviar}
          cara={resolverCara ? resolverCara(pruebasAEnviar[0]) : cara}
          tareaSeguimientoId={null}
          tareaSeguimientoIds={seguimientosACerrar}
          // En el flujo afuera siempre pasamos carpetasInfo si hay elegibles
          // multi-carpeta; el submodal pintara acordeones por articulo.
          carpetaInfo={null}
          carpetasInfo={(() => {
            // Juntar carpetas unicas de los seleccionados. Jos 2026-12-07:
            // siempre pasar el array (aunque sea 1 sola carpeta) para que
            // el submodal pinte el acordeon con el nombre del articulo.
            const map = new Map<number, { id: number; nombre: string; enlaceInterno: string | null }>();
            for (const e of artesElegiblesPedido) {
              if (!selPedido.has(e.prueba.id)) continue;
              if (e.carpetaId == null) continue;
              if (!map.has(e.carpetaId)) {
                map.set(e.carpetaId, { id: e.carpetaId, nombre: e.carpetaNombre || `Artículo #${e.carpetaId}`, enlaceInterno: null });
              }
            }
            return map.size > 0 ? Array.from(map.values()) : undefined;
          })()}
          isDark={isDark}
          onClose={() => setShowPedidoAfuera(false)}
          onCreated={() => {
            setShowPedidoAfuera(false);
            setSelPedido(new Set());
            queryClient.invalidateQueries({ queryKey: ['pruebas-color', 'tareas', pruebaId] });
          }}
        />
      )}
      <div className={`px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide flex items-center gap-1.5 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
        <ClipboardList className="h-3 w-3" /> {titulo || 'Tareas de la prueba'} ({tareas.length})
      </div>
      <div className={`px-3 pb-3 space-y-1.5`}>
        {tareas.map(t => {
          const esRevision = t.tipo === 'Revisión de artes';
          const esSeguimiento = t.tipo === 'Seguimiento Prueba de color';
          // Jos 2026-11-27: la tarea de rechazo ahora es 'Corrección' (tipo
          // que ya existía). La detectamos para mostrar la etiqueta correcta
          // en el drawer y no pintar "Corrección" a secas (viene de RA).
          const esCorreccionArte = t.tipo === 'Corrección';
          const asignados = t.asignado ? t.asignado.split(',').map(s => s.trim()).filter(Boolean) : [];
          const asignadosMostrar = asignados.slice(0, 2);
          const extra = asignados.length - asignadosMostrar.length;
          // Jos 2026-10-12: Aprobar/Rechazar solo Diseño; Finalizar solo Analista.
          const puedeAprobar = esRevision && t.estatus === 'Pendiente' && puedeRevisar;
          const puedeFinalizar = esSeguimiento && t.estatus === 'Pendiente' && puedeCrear;
          const tieneAcciones = puedeAprobar || puedeFinalizar;

          // Jos 2026-10-12: una tarea ya resuelta (Rechazado/Atendido/
          // Finalizada) tambien debe poder abrirse — en modo solo lectura —
          // para consultar el motivo que quedo guardado en la evidencia.
          // Jos 2026-11-27: si la tarea pertenece al batch (hermanas disponibles),
          // mostramos a QUÉ arte específico corresponde la tarea (v4, v3…).
          let arteAsociado: { version: number; nombre: string | null } | null = null;
          // Jos 2026-11-27: la tarea puede ser (a) individual con pruebaColorId
          // -> etiquetamos con v+nombre de esa prueba; (b) batch con
          // pruebaColorIds array -> mostramos "N artes" para avisar que agrupa.
          let countBatch: number | null = null;
          // Akary 2026-12-03: artículo (carpeta) de la tarea. En el modelo de
          // carpetas, Seguimiento y Corrección se crean UNA POR CARPETA; como
          // la solicitud ya se ve en una sola lista, sin esto no se distingue
          // de qué artículo es cada una.
          let carpetaNombre: string | null = null;
          if (t.contenido) {
            try {
              const c = JSON.parse(t.contenido);
              if (typeof c.carpetaNombre === 'string' && c.carpetaNombre.trim()) {
                carpetaNombre = c.carpetaNombre.trim();
              }
              if (Array.isArray(c.pruebaColorIds) && c.pruebaColorIds.length > 1) {
                countBatch = c.pruebaColorIds.length;
              } else if (pruebasHermanas && pruebasHermanas.length > 1) {
                // Las tareas por carpeta con UN solo arte traen el id dentro
                // de pruebaColorIds (array de 1), sin pruebaColorId suelto.
                const pid = Number(
                  Array.isArray(c.pruebaColorIds) && c.pruebaColorIds.length === 1
                    ? c.pruebaColorIds[0]
                    : c.pruebaColorId,
                );
                if (Number.isFinite(pid)) {
                  const p = pruebasHermanas.find(x => x.id === pid);
                  if (p) arteAsociado = { version: p.version, nombre: p.nombre_arte };
                }
              }
            } catch { /* ignore */ }
          }
          const nombreTarea = esRevision ? 'Revisión de artes' : esSeguimiento ? 'Seguimiento' : esCorreccionArte ? 'Corrección de arte' : t.tipo;
          return (
            <div
              key={t.id}
              role="button"
              tabIndex={0}
              onClick={() => setOpenTareaId(t.id)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenTareaId(t.id); } }}
              className={`w-full rounded-lg border text-left transition-colors cursor-pointer ${isDark ? 'bg-zinc-800/60 border-zinc-700 hover:bg-zinc-800 hover:border-fuchsia-500/40' : 'bg-white border-gray-200 hover:bg-gray-50 hover:border-fuchsia-300'}`}
              title={tieneAcciones ? 'Abrir tarea para atender' : 'Ver detalle de la tarea'}
            >
              <div className="px-2.5 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 flex-1 flex-wrap">
                  <span className={`shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${estadoColor(t.estatus)}`}>
                    {t.estatus || 'Sin estado'}
                  </span>
                  <span className={`text-xs font-medium truncate ${isDark ? 'text-zinc-100' : 'text-gray-800'}`} title={t.tipo || ''}>
                    {nombreTarea}
                  </span>
                  {carpetaNombre && (
                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium truncate max-w-[180px] ${isDark ? 'bg-zinc-700/60 text-zinc-200 border border-zinc-600' : 'bg-gray-100 text-gray-700 border border-gray-200'}`} title={carpetaNombre}>
                      {carpetaNombre}
                    </span>
                  )}
                  {arteAsociado && (
                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium truncate max-w-[160px] ${isDark ? 'bg-fuchsia-500/15 text-fuchsia-200 border border-fuchsia-500/30' : 'bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200'}`} title={arteAsociado.nombre || ''}>
                      v{arteAsociado.version}{arteAsociado.nombre ? ` · ${arteAsociado.nombre}` : ''}
                    </span>
                  )}
                  {countBatch && (
                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${isDark ? 'bg-fuchsia-500/15 text-fuchsia-200 border border-fuchsia-500/30' : 'bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200'}`}>
                      {countBatch} artes
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {/* Jos 2026-11-30: botón ZIP masivo de esta tarea. Baja solo
                      los artes que la tarea maneja (pruebas del batch + arte
                      propio + adjuntos de aprobación). */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const refs = (pruebasHermanas && pruebasHermanas.length > 0 ? pruebasHermanas : [prueba]).map(p => ({
                        id: p.id, archivo: p.archivo, nombre_arte: p.nombre_arte, version: p.version,
                      }));
                      pruebasColorService.descargarArtesDeTarea(t, refs).catch((err) => {
                        alert(err instanceof Error ? err.message : 'No se pudo descargar');
                      });
                    }}
                    className={`p-1 rounded border transition-colors ${isDark ? 'border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/10' : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'}`}
                    title="Descargar los artes de esta tarea (ZIP)"
                  >
                    <Download className="h-3 w-3" />
                  </button>
                  <ChevronRight className={`h-3.5 w-3.5 ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-600'}`} />
                </div>
              </div>
              {asignados.length > 0 && (
                <div className={`px-2.5 pb-2 flex items-center gap-1.5 text-[11px] ${isDark ? 'text-zinc-300' : 'text-gray-600'}`}>
                  <Users className={`h-3 w-3 shrink-0 ${isDark ? 'text-zinc-500' : 'text-gray-400'}`} />
                  <span className="truncate" title={asignados.join(', ')}>
                    {asignadosMostrar.join(', ')}
                    {extra > 0 && (
                      <span className={`ml-1 font-medium ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-700'}`}>+{extra} más</span>
                    )}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Modal secundario de atención de tarea.
          [Fix #258] Jos: debe abrirse "otro modal" encima del principal con la
          info de la tarea + acciones aprobar/rechazar/finalizar. Overlay con
          z-index mayor al principal (z-[80]) y stop-propagation al clickear el
          contenido para que no cierre el modal padre.
          Jos 2026-11-27: si la tarea es de una prueba individual del batch
          (contenido.pruebaColorId apunta a una hermana distinta del
          representante), usar ESA prueba. Antes se mostraba el representante
          (v2) incluso en tareas de v1 (nombre/version incorrectos en el modal). */}
      {tareaAbierta && (() => {
        // Jos 2026-11-27: si la tarea referencia una prueba individual
        // distinta del representante del batch, usar ESA. Antes se pasaba
        // siempre el representante (v2) incluso en tareas de v1 — el back
        // lanzaba "La tarea no pertenece a esta prueba de color".
        let pruebaParaModal = prueba;
        if (tareaAbierta.contenido && pruebasHermanas) {
          try {
            const c = JSON.parse(tareaAbierta.contenido);
            const pidSingular = Number(c.pruebaColorId);
            const match = Number.isFinite(pidSingular)
              ? pruebasHermanas.find(p => p.id === pidSingular)
              : undefined;
            if (match) {
              pruebaParaModal = match;
            } else if (Array.isArray(c.pruebaColorIds)) {
              // Akary 2026-12-03: las tareas agrupadas por carpeta (Seguimiento
              // / Corrección del modelo de carpetas) solo traen pruebaColorIds.
              // Si el representante no es una de ellas, usar la primera hermana
              // que sí: el back rechaza la acción cuando la prueba no pertenece
              // a la tarea, y los flags de Impresión/Recepción son por prueba.
              const ids = new Set((c.pruebaColorIds as unknown[]).map(v => Number(v)));
              if (!ids.has(prueba.id)) {
                const delGrupo = pruebasHermanas.find(p => ids.has(p.id));
                if (delGrupo) pruebaParaModal = delGrupo;
              }
            }
          } catch { /* ignore */ }
        }
        // Circuito con el que se abre la tarea: el del arte al que pertenece
        // cuando el padre sabe resolverlo (solicitud multi-carpeta); si no, el
        // circuito fijo de la card, como siempre.
        const caraParaModal = resolverCara ? resolverCara(pruebaParaModal) : cara;
        return contenidoBatch ? (
          <AtenderRevisionBatchModal
            tarea={tareaAbierta}
            pruebas={pruebasDelBatch}
            isLoadingPruebas={pruebasBatchQuery.isLoading}
            cara={cara}
            isDark={isDark}
            puedeRevisar={puedeRevisar}
            onClose={() => setOpenTareaId(null)}
            // Jos 2026-11-24: usar mutateAsync para que el masivo pueda
            // serializar las resoluciones con await y evitar race en la
            // evidencia de la tarea (el back lee/escribe evidencia JSON).
            onResolverArte={async (pruebaIdObjetivo, accion, opts) => {
              await resolver.mutateAsync({
                tareaId: tareaAbierta.id,
                accion,
                comentario: opts?.comentario,
                archivo_adjunto: opts?.archivo_adjunto,
                enlace_adjunto: opts?.enlace_adjunto,
                referencia_adjunto: opts?.referencia_adjunto,
                pruebaIdObjetivo,
              });
            }}
            isSaving={resolver.isPending}
          />
        ) : (
          <AtenderTareaModal
            tarea={tareaAbierta}
            prueba={pruebaParaModal}
            pruebasHermanas={pruebasHermanas}
            cara={caraParaModal}
            isDark={isDark}
            puedeCrear={puedeCrear}
            puedeRevisar={puedeRevisar}
            esUltimaRevision={tareaAbierta.id === idUltimaRevision}
            yaTieneImpresion={tareas.some(t => tareaReferenciaA(t, pruebaParaModal.id, 'Impresión') && !esEstatusTerminal(t.estatus))}
            yaTieneRecepcion={tareas.some(t => tareaReferenciaA(t, pruebaParaModal.id, 'Recepción') && !esEstatusTerminal(t.estatus))}
            onClose={() => setOpenTareaId(null)}
            onAprobar={(opts) => resolver.mutate({ tareaId: tareaAbierta.id, accion: 'aprobar', comentario: opts?.comentario, archivo_adjunto: opts?.archivo_adjunto, enlace_adjunto: opts?.enlace_adjunto, referencia_adjunto: opts?.referencia_adjunto, pruebaIdObjetivo: pruebaParaModal.id })}
            onRechazar={(comentario, adjuntos) => resolver.mutate({ tareaId: tareaAbierta.id, accion: 'rechazar', comentario, archivo_adjunto: adjuntos?.archivo_adjunto, enlace_adjunto: adjuntos?.enlace_adjunto, referencia_adjunto: adjuntos?.referencia_adjunto, pruebaIdObjetivo: pruebaParaModal.id })}
            onFinalizar={() => resolver.mutate({ tareaId: tareaAbierta.id, accion: 'finalizar', pruebaIdObjetivo: pruebaParaModal.id })}
            isSaving={resolver.isPending}
          />
        );
      })()}
    </div>
  );
}

// ─── Modal secundario: atender tarea de prueba de color ─────────────────
// [Fix #258] Overlay por encima del modal principal con info + acciones.
// Reutilizable: también puede invocarse desde el drawer de notificaciones.
function AtenderTareaModal({
  tarea,
  prueba,
  pruebasHermanas,
  cara,
  isDark,
  puedeCrear,
  puedeRevisar,
  esUltimaRevision,
  yaTieneImpresion,
  yaTieneRecepcion,
  onClose,
  onAprobar,
  onRechazar,
  onFinalizar,
  isSaving,
}: {
  tarea: TareaAsociadaPruebaColor;
  prueba: PruebaColor;
  // Jos 2026-11-27: pruebas hermanas del batch — permite al submodal Pedido
  // de Impresion crear una tarea Impresion por cada arte aprobado cuando la
  // tarea Seguimiento es batch (N>=2 artes).
  pruebasHermanas?: PruebaColor[];
  cara: SolicitudCara | null;
  isDark: boolean;
  puedeCrear: boolean;
  puedeRevisar: boolean;
  // true si esta es la tarea de Revision mas reciente de la prueba.
  // Rechazos viejos (de iteraciones anteriores) tienen esto en false.
  esUltimaRevision: boolean;
  // Jos 2026-11-12: true si ya existe una tarea de Impresion para esta prueba.
  // Se usa para deshabilitar el botón "Pedido de impresión" y evitar duplicados.
  yaTieneImpresion: boolean;
  // Jos 2026-11-12: true si ya existe una tarea de Recepción para esta prueba.
  // Se usa para ocultar el botón "Crear recepción" en la tarea Impresión.
  yaTieneRecepcion: boolean;
  onClose: () => void;
  // Jos 2026-10-29: en Revision Anticipada la aprobacion abre modal con
  // motivo + archivo + enlace (igual al rechazo pero en verde). Para PC
  // sigue siendo click directo sin modal.
  onAprobar: (opts?: { comentario?: string; archivo_adjunto?: string | null; enlace_adjunto?: string | null; referencia_adjunto?: string | null }) => void;
  onRechazar: (comentario?: string, adjuntos?: { archivo_adjunto?: string | null; enlace_adjunto?: string | null; referencia_adjunto?: string | null }) => void;
  onFinalizar: () => void;
  isSaving: boolean;
}) {
  const queryClient = useQueryClient();
  // Jos 2026-11-27: form inline de "Subir nueva versión" dentro de la tarea
  // Corrección — en vez de navegar a Propuestas, el asesor sube el archivo
  // aquí mismo. Al guardar: pruebasColorService.reenviar() sobreescribe la
  // prueba con el nuevo arte, vuelve a 'revision_artes' y el back crea una
  // nueva tarea de Revisión para Diseño (mismo flujo que al crear la prueba).
  // Soporta N artes (tarea Corrección agrupada): estado por pruebaId en Maps.
  type ReenvioFormState = {
    nombreOriginal: string;
    nombre: string;
    archivoUrl: string | null;
    archivoNombre: string;
    enlace: string;
    // Jos 2026-12-15: nota para Diseño; viaja a la nueva tarea de Revisión.
    nota: string;
    subiendo: boolean;
    error: string | null;
  };
  const [reenvioForms, setReenvioForms] = useState<Map<number, ReenvioFormState>>(new Map());
  const [reenvioGuardando, setReenvioGuardando] = useState(false);
  const [reenvioMasivoError, setReenvioMasivoError] = useState<string | null>(null);
  const openReenvio = (pruebaId: number, nombreArte: string) => {
    setReenvioForms(prev => {
      if (prev.has(pruebaId)) return prev;
      const next = new Map(prev);
      next.set(pruebaId, {
        nombreOriginal: nombreArte,
        nombre: nombreArte,
        archivoUrl: null,
        archivoNombre: '',
        enlace: '',
        nota: '',
        subiendo: false,
        error: null,
      });
      return next;
    });
  };
  const closeReenvio = (pruebaId: number) => {
    setReenvioForms(prev => {
      if (!prev.has(pruebaId)) return prev;
      const next = new Map(prev);
      next.delete(pruebaId);
      return next;
    });
  };
  const updateReenvio = (pruebaId: number, patch: Partial<ReenvioFormState>) => {
    setReenvioForms(prev => {
      const cur = prev.get(pruebaId);
      if (!cur) return prev;
      const next = new Map(prev);
      next.set(pruebaId, { ...cur, ...patch });
      return next;
    });
  };
  const subirReenvioArchivo = async (pruebaId: number, file: File) => {
    updateReenvio(pruebaId, { subiendo: true, error: null });
    try {
      const res = await uploadsService.uploadFile(file, 'pruebas-color');
      updateReenvio(pruebaId, { subiendo: false, archivoUrl: res.url, archivoNombre: file.name });
    } catch (e) {
      updateReenvio(pruebaId, { subiendo: false, error: e instanceof Error ? e.message : 'Error al subir archivo' });
    }
  };
  // Envía al back una sola prueba y devuelve true si tuvo éxito.
  const enviarUnReenvio = async (pruebaId: number): Promise<boolean> => {
    const form = reenvioForms.get(pruebaId);
    if (!form) return false;
    // Jos 2026-12-15: ya no es obligatorio subir archivo o link; si no viene
    // nada, el back reenvía el arte actual (p.ej. el link del cliente ya
    // actualizado) y la nota le llega a Diseño en la tarea de Revisión.
    try {
      await pruebasColorService.reenviar(pruebaId, {
        archivo: form.archivoUrl || '',
        enlace_externo: form.enlace.trim() || null,
        nombre_arte: form.nombre.trim() || form.nombreOriginal,
        nota_correccion: form.nota.trim() || undefined,
      });
      return true;
    } catch (e) {
      updateReenvio(pruebaId, { error: e instanceof Error ? e.message : 'Error al reenviar la prueba' });
      return false;
    }
  };
  const confirmarReenvio = async (pruebaId: number) => {
    setReenvioGuardando(true);
    const ok = await enviarUnReenvio(pruebaId);
    if (ok) {
      queryClient.invalidateQueries({ queryKey: ['pruebas-color'] });
      queryClient.invalidateQueries({ queryKey: ['tareas'] });
      queryClient.invalidateQueries({ queryKey: ['notificaciones'] });
      closeReenvio(pruebaId);
      // Si no quedan forms abiertos, cerramos el modal padre.
      setReenvioForms(prev => {
        if (prev.size === 0) onClose();
        return prev;
      });
    }
    setReenvioGuardando(false);
  };
  // Jos 2026-11-27: enviar TODOS los forms en un solo POST batch — el back
  // actualiza las N pruebas y crea UNA sola tarea 'Revisión de artes'
  // agrupada para Diseño (en vez de N tareas individuales).
  const confirmarReenvioMasivo = async () => {
    setReenvioMasivoError(null);
    const entries = Array.from(reenvioForms.entries());
    // Jos 2026-12-15: archivo/link opcionales (ver enviarUnReenvio).
    setReenvioGuardando(true);
    try {
      await pruebasColorService.reenviarBatch({
        pruebas: entries.map(([pruebaId, f]) => ({
          pruebaId,
          archivo: f.archivoUrl || '',
          enlace_externo: f.enlace.trim() || null,
          nombre_arte: f.nombre.trim() || f.nombreOriginal,
          nota_correccion: f.nota.trim() || undefined,
        })),
      });
      queryClient.invalidateQueries({ queryKey: ['pruebas-color'] });
      queryClient.invalidateQueries({ queryKey: ['tareas'] });
      queryClient.invalidateQueries({ queryKey: ['notificaciones'] });
      setReenvioForms(new Map());
      onClose();
    } catch (e) {
      setReenvioMasivoError(e instanceof Error ? e.message : 'Error al reenviar pruebas en lote');
    } finally {
      setReenvioGuardando(false);
    }
  };
  const esRevision = tarea.tipo === 'Revisión de artes';
  const esSeguimiento = tarea.tipo === 'Seguimiento Prueba de color';
  const esImpresion = tarea.tipo === 'Impresión';
  const esRecepcion = tarea.tipo === 'Recepción';
  const esRevisionAnticipada = prueba.tipo === 'revision_anticipada';

  // Jos 2026-12-04: la tarea batch ya no se parte por carpeta — una sola
  // tarea Seguimiento/Corrección puede abarcar N carpetas. Leemos
  // contenido.carpetas[] (nuevo) y mantenemos el fallback a carpetaId/
  // carpetaNombre (singular, tareas viejas con 1 sola carpeta).
  type CarpetaInfo = {
    id: number;
    nombre: string;
    enlaceCliente: string | null;
    enlaceInterno: string | null;
  };
  const carpetasInfoContenido = useMemo((): CarpetaInfo[] => {
    if (!tarea.contenido) return [];
    try {
      const c = JSON.parse(tarea.contenido) as {
        carpetas?: Array<{
          id?: number;
          nombre?: string;
          enlaceCliente?: string | null;
          enlaceInterno?: string | null;
        }>;
        carpetaId?: number;
        carpetaNombre?: string;
        enlaceCliente?: string | null;
        enlaceInterno?: string | null;
      };
      if (Array.isArray(c.carpetas) && c.carpetas.length > 0) {
        return c.carpetas
          .filter(x => typeof x.id === 'number' && typeof x.nombre === 'string')
          .map(x => ({
            id: x.id as number,
            nombre: x.nombre as string,
            enlaceCliente: x.enlaceCliente ?? null,
            enlaceInterno: x.enlaceInterno ?? null,
          }));
      }
      // Legacy singular
      if (typeof c.carpetaId === 'number' && typeof c.carpetaNombre === 'string') {
        return [{
          id: c.carpetaId,
          nombre: c.carpetaNombre,
          enlaceCliente: c.enlaceCliente ?? null,
          enlaceInterno: c.enlaceInterno ?? null,
        }];
      }
      return [];
    } catch { return []; }
  }, [tarea.contenido]);
  // Jos 2026-12-15: una Corrección de UN arte del modelo de carpetas no traía
  // la carpeta en contenido (el back ya la manda; esto cubre tareas viejas).
  // Se resuelve con el listado de carpetas de la propuesta.
  const necesitaCarpetaFallback = tarea.tipo === 'Corrección' && carpetasInfoContenido.length === 0 && prueba.carpeta_id != null;
  const carpetasFallbackQuery = useQuery({
    queryKey: ['pruebas-color', 'carpetas', 'propuesta', prueba.propuesta_id, 'fallback-correccion'],
    queryFn: () => pruebasColorService.listarCarpetas({ propuesta_id: prueba.propuesta_id }),
    enabled: necesitaCarpetaFallback,
    staleTime: 10 * 1000,
  });
  const carpetasInfo = useMemo((): CarpetaInfo[] => {
    if (carpetasInfoContenido.length > 0 || !necesitaCarpetaFallback) return carpetasInfoContenido;
    const ids = new Set<number>([prueba, ...(pruebasHermanas || [])].map(p => p.carpeta_id).filter((x): x is number => typeof x === 'number'));
    return (carpetasFallbackQuery.data || [])
      .filter(c => ids.has(c.id))
      .map(c => ({ id: c.id, nombre: c.nombre_articulo, enlaceCliente: c.enlace_cliente, enlaceInterno: c.enlace_interno }));
  }, [carpetasInfoContenido, necesitaCarpetaFallback, carpetasFallbackQuery.data, prueba, pruebasHermanas]);
  // Alias singular para los sitios del render que esperan una sola carpeta.
  const carpetaInfo = carpetasInfo.length > 0 ? carpetasInfo[0] : null;
  // Jos 2026-12-01: en Impresion/Recepcion NO mostrar enlace cliente (queda
  // atrás en revisión). En Seguimiento y Corrección sí se muestra el cliente.
  const mostrarEnlaceCliente = carpetasInfo.length > 0 && (esSeguimiento || tarea.tipo === 'Corrección');
  // Jos 2026-11-27: la tarea Corrección queda SOLO LECTURA cuando ya fue
  // atendida (asesor ya reenvió y nueva Revisión creada). Antes el modal
  // seguía mostrando el form "Subir nueva versión" aunque la tarea estaba
  // Finalizada, lo que permitía duplicar reenvíos.
  const tareaEstatusLower = (tarea.estatus || '').toLowerCase();
  const tareaYaCerrada = ['atendido', 'rechazado', 'finalizada', 'finalizado', 'cerrada', 'cerrado'].includes(tareaEstatusLower);
  // Jos 2026-11-27: la tarea Impresión/Recepción tiene su propio campania_id
  // (se heredó al crear la tarea). Preferimos ese al de la prueba porque la
  // prueba puede estar sin sincronizar (nacida en propuesta). Fallback a
  // prueba.campania_id para flows donde la tarea no lo tiene.
  const campaniaIdEfectivo: number | null = (tarea.campania_id as number | null | undefined) ?? prueba.campania_id ?? null;
  // Jos 2026-11-27: tareas tipo 'Prueba de Color' con requiereNuevaVersion
  // son el aviso al asesor de que su arte fue RECHAZADO. Render especial
  // con motivo + archivos de referencia + botón para subir nueva versión.
  // Soporta DOS variantes: (a) 1 arte rechazado (contenido raíz) y (b)
  // batch de N artes rechazados (contenido.artes array). El render pinta
  // una card por arte.
  type ArteRechazado = {
    pruebaColorId: number | null;
    version: number | null;
    nombreArte: string | null;
    scId: number | null;
    arte: string | null;
    carpetaId: number | null;
    motivo: string;
    archivoAdjunto: string | null;
    enlaceAdjunto: string | null;
  };
  // Jos 2026-11-27: Seguimiento batch — N artes aprobados en una sola tarea.
  // El render lista cada arte con su motivo de aprobación (si lo hay) para
  // que el analista sepa qué va a avanzar al proveedor y pueda finalizar
  // todo el grupo de un solo click.
  type ArteSeguimiento = {
    pruebaColorId: number | null;
    version: number | null;
    nombreArte: string | null;
    arte: string | null;
    carpetaId: number | null;
    motivoAprobacion: string | null;
    aprobacionArchivo: string | null;
    aprobacionEnlace: string | null;
  };
  const avisoSeguimiento = useMemo((): { propuestaId: number | null; artes: ArteSeguimiento[] } | null => {
    if (tarea.tipo !== 'Seguimiento Prueba de color' || !tarea.contenido) return null;
    try {
      const c = JSON.parse(tarea.contenido) as {
        esBatch?: boolean;
        propuestaId?: number;
        artes?: Array<{
          pruebaColorId?: number;
          version?: number;
          nombreArte?: string | null;
          arte?: string | null;
          carpetaId?: number | null;
          motivoAprobacion?: string | null;
          aprobacionArchivo?: string | null;
          aprobacionEnlace?: string | null;
        }>;
      };
      if (!c.esBatch || !Array.isArray(c.artes) || c.artes.length === 0) return null;
      return {
        propuestaId: c.propuestaId || null,
        artes: c.artes.map(a => ({
          pruebaColorId: a.pruebaColorId ?? null,
          version: a.version ?? null,
          nombreArte: a.nombreArte ?? null,
          arte: a.arte ?? null,
          carpetaId: a.carpetaId ?? null,
          motivoAprobacion: a.motivoAprobacion ?? null,
          aprobacionArchivo: a.aprobacionArchivo ?? null,
          aprobacionEnlace: a.aprobacionEnlace ?? null,
        })),
      };
    } catch { return null; }
  }, [tarea.tipo, tarea.contenido]);
  // Jos 2026-12-07: tarea Impresión / Recepción multi-arte. El contenido
  // trae artes[] con {pruebaColorId, carpetaId, numImpresiones}. Enriquecemos
  // con pruebasHermanas para traer version/nombre/arte. Si NO hay artes[]
  // regresa null -> flujo single-arte legacy.
  type ArteImpresion = {
    pruebaColorId: number | null;
    version: number | null;
    nombreArte: string | null;
    arte: string | null;
    carpetaId: number | null;
    numImpresiones: number;
  };
  const avisoImpresion = useMemo((): { artes: ArteImpresion[] } | null => {
    if ((tarea.tipo !== 'Impresión' && tarea.tipo !== 'Recepción') || !tarea.contenido) return null;
    try {
      const c = JSON.parse(tarea.contenido) as {
        artes?: Array<{
          pruebaColorId?: number;
          carpetaId?: number | null;
          numImpresiones?: number;
        }>;
      };
      if (!Array.isArray(c.artes) || c.artes.length === 0) return null;
      return {
        artes: c.artes.map(a => {
          const p = pruebasHermanas?.find(x => x.id === a.pruebaColorId);
          return {
            pruebaColorId: a.pruebaColorId ?? null,
            version: p?.version ?? null,
            nombreArte: p?.nombre_arte ?? null,
            arte: p?.archivo ?? null,
            carpetaId: a.carpetaId ?? null,
            numImpresiones: a.numImpresiones ?? 1,
          };
        }),
      };
    } catch { return null; }
  }, [tarea.tipo, tarea.contenido, pruebasHermanas]);
  const avisoRechazo = useMemo((): { propuestaId: number | null; artes: ArteRechazado[] } | null => {
    // Jos 2026-11-27: la tarea de rechazo ahora se crea como 'Corrección'
    // (antes 'Prueba de Color'). Soportamos ambas para no romper tareas viejas.
    if ((tarea.tipo !== 'Prueba de Color' && tarea.tipo !== 'Corrección') || !tarea.contenido) return null;
    try {
      const c = JSON.parse(tarea.contenido) as {
        pruebaColorId?: number;
        pruebaColorIds?: number[];
        scId?: number;
        propuestaId?: number;
        version?: number;
        requiereNuevaVersion?: boolean;
        esBatch?: boolean;
        carpetaId?: number | null;
        motivoRechazo?: string;
        archivoAdjunto?: string;
        enlaceAdjunto?: string;
        artes?: Array<{
          pruebaColorId?: number;
          version?: number;
          scId?: number;
          nombreArte?: string | null;
          arte?: string | null;
          carpetaId?: number | null;
          motivoRechazo?: string | null;
          archivoAdjunto?: string | null;
          enlaceAdjunto?: string | null;
        }>;
      };
      if (!c.requiereNuevaVersion) return null;
      // Variante batch
      if (c.esBatch && Array.isArray(c.artes) && c.artes.length > 0) {
        return {
          propuestaId: c.propuestaId || null,
          artes: c.artes.map(a => ({
            pruebaColorId: a.pruebaColorId ?? null,
            version: a.version ?? null,
            nombreArte: a.nombreArte ?? null,
            scId: a.scId ?? c.scId ?? null,
            arte: a.arte ?? null,
            carpetaId: a.carpetaId ?? null,
            motivo: a.motivoRechazo || '',
            archivoAdjunto: a.archivoAdjunto || null,
            enlaceAdjunto: a.enlaceAdjunto || null,
          })),
        };
      }
      // Variante individual (legacy / 1-arte)
      return {
        propuestaId: c.propuestaId || null,
        artes: [{
          pruebaColorId: c.pruebaColorId ?? null,
          version: c.version ?? null,
          nombreArte: null,
          scId: c.scId ?? null,
          arte: null,
          // Jos 2026-12-15: la Corrección de UN arte del modelo de carpetas
          // también va dentro de su acordeón (enlaces cliente/interno).
          carpetaId: (typeof c.carpetaId === 'number' ? c.carpetaId : null)
            ?? (c.pruebaColorId === prueba.id ? (prueba.carpeta_id ?? null) : null),
          motivo: c.motivoRechazo || '',
          archivoAdjunto: c.archivoAdjunto || null,
          enlaceAdjunto: c.enlaceAdjunto || null,
        }],
      };
    } catch { return null; }
  }, [tarea.tipo, tarea.contenido, prueba.id, prueba.carpeta_id]);
  // Jos 2026-11-27: al abrir una tarea Corrección batch (N>1 artes),
  // auto-abrimos el form de TODOS los artes para forzar al asesor a
  // corregirlos todos antes de habilitar el botón masivo (no se permite
  // enviar parcial — debe corregir las N pruebas para crear UNA sola
  // tarea Revisión de artes nueva). NO abrir si la tarea ya está cerrada.
  useEffect(() => {
    if (!avisoRechazo) return;
    if (avisoRechazo.artes.length <= 1) return;
    if (tareaYaCerrada) return;
    setReenvioForms(prev => {
      let next = prev;
      for (const arte of avisoRechazo.artes) {
        if (arte.pruebaColorId && !next.has(arte.pruebaColorId)) {
          if (next === prev) next = new Map(prev);
          next.set(arte.pruebaColorId, {
            nombreOriginal: arte.nombreArte || '',
            nombre: arte.nombreArte || '',
            archivoUrl: null,
            archivoNombre: '',
            enlace: '',
            nota: '',
            subiendo: false,
            error: null,
          });
        }
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [avisoRechazo?.artes.length]);
  // Jos 2026-11-12: la tarea Recepción guarda la guía PDF en evidencia
  // (JSON) y la fecha estimada en fecha_fin. Las leemos para mostrar al
  // abrir el detalle (así el usuario puede revisar antes de atenderla).
  const recepcionGuiaPdfUrl = useMemo(() => {
    if (!esRecepcion || !tarea.evidencia) return null;
    try {
      const obj = JSON.parse(tarea.evidencia);
      return typeof obj?.guia_pdf === 'string' ? obj.guia_pdf : null;
    } catch { return null; }
  }, [esRecepcion, tarea.evidencia]);
  const recepcionFechaEstimada = esRecepcion ? tarea.fecha_fin : null;
  const numImpresionesRecibidas = useMemo(() => {
    if (!esRecepcion || !tarea.evidencia) return null;
    try {
      const obj = JSON.parse(tarea.evidencia);
      return typeof obj?.num_recibidas === 'number' ? obj.num_recibidas : null;
    } catch { return null; }
  }, [esRecepcion, tarea.evidencia]);
  const asignados = tarea.asignado ? tarea.asignado.split(',').map(s => s.trim()).filter(Boolean) : [];
  const [showRechazoInput, setShowRechazoInput] = useState(false);
  const [comentarioRechazo, setComentarioRechazo] = useState('');
  // Jos 2026-10-29: estado del modal de aprobacion en RA (motivo + archivo + enlace).
  const [showAprobacionInput, setShowAprobacionInput] = useState(false);
  const [comentarioAprobacion, setComentarioAprobacion] = useState('');
  const [aprobacionFile, setAprobacionFile] = useState<File | null>(null);
  const [aprobacionFileUrl, setAprobacionFileUrl] = useState<string | null>(null);
  const [aprobacionFileUploading, setAprobacionFileUploading] = useState(false);
  const [aprobacionEnlace, setAprobacionEnlace] = useState('');
  const handleUploadAprobacion = async (file: File) => {
    setAprobacionFileUploading(true);
    try {
      const res = await uploadsService.uploadFile(file, 'pruebas-color/aprobaciones');
      setAprobacionFile(file);
      setAprobacionFileUrl(res.url);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error al subir archivo');
      setAprobacionFile(null);
      setAprobacionFileUrl(null);
    } finally {
      setAprobacionFileUploading(false);
    }
  };
  // Jos 2026-10-29: pedido de impresion desde la tarea Seguimiento.
  const [showPedidoImpresion, setShowPedidoImpresion] = useState(false);
  const [showRecepcion, setShowRecepcion] = useState(false);
  // Jos 2026-10-12: scroll automatico al abrir el form de rechazo para
  // que los campos de adjuntos sean visibles sin scroll manual.
  const rechazoFormRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (showRechazoInput && rechazoFormRef.current) {
      rechazoFormRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [showRechazoInput]);
  // Jos 2026-10-12: adjuntos opcionales del rechazo. Van al back y
  // aparecen en la notificacion al creador.
  const [rechazoFile, setRechazoFile] = useState<File | null>(null);
  const [rechazoFileUrl, setRechazoFileUrl] = useState<string | null>(null);
  const [rechazoFileUploading, setRechazoFileUploading] = useState(false);
  const [rechazoEnlace, setRechazoEnlace] = useState('');
  const handleUploadRechazo = async (file: File) => {
    setRechazoFileUploading(true);
    try {
      const res = await uploadsService.uploadFile(file, 'pruebas-color/rechazos');
      setRechazoFile(file);
      setRechazoFileUrl(res.url);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error al subir archivo');
      setRechazoFile(null);
      setRechazoFileUrl(null);
    } finally {
      setRechazoFileUploading(false);
    }
  };
  // Jos 2026-12-29 (Asana 1216760439486661): al aprobar o rechazar hay 2
  // adjuntos posibles: el que REEMPLAZA el arte (de siempre) y una
  // referencia que NO reemplaza, solo se adjunta para el analista.
  const [refRevFile, setRefRevFile] = useState<File | null>(null);
  const [refRevFileUrl, setRefRevFileUrl] = useState<string | null>(null);
  const [refRevUploading, setRefRevUploading] = useState(false);
  const handleUploadReferenciaRev = async (file: File) => {
    setRefRevUploading(true);
    try {
      const res = await uploadsService.uploadFile(file, 'pruebas-color/referencias');
      setRefRevFile(file);
      setRefRevFileUrl(res.url);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error al subir la referencia');
      setRefRevFile(null);
      setRefRevFileUrl(null);
    } finally {
      setRefRevUploading(false);
    }
  };
  const renderCampoReferenciaRev = (tono: 'rechazo' | 'aprobacion') => (
    <div className="pt-2 space-y-1.5">
      <div className={`text-[11px] font-semibold ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>
        Adjuntar referencia (opcional, no reemplaza el arte)
      </div>
      {refRevFile && refRevFileUrl ? (
        <div className={`flex items-center gap-2 text-xs rounded border px-2 py-1.5 ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-200' : 'bg-white border-gray-300 text-gray-700'}`}>
          <FileImage className="h-3.5 w-3.5" />
          <span className="truncate flex-1">{refRevFile.name}</span>
          <button
            type="button"
            onClick={() => { setRefRevFile(null); setRefRevFileUrl(null); }}
            className={`text-[10px] font-medium ${tono === 'rechazo' ? (isDark ? 'text-fuchsia-300 hover:text-fuchsia-200' : 'text-fuchsia-700 hover:text-fuchsia-900') : (isDark ? 'text-emerald-300 hover:text-emerald-200' : 'text-emerald-700 hover:text-emerald-900')}`}
          >
            Quitar
          </button>
        </div>
      ) : (
        <input
          type="file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUploadReferenciaRev(f); e.target.value = ''; }}
          disabled={refRevUploading}
          className={`w-full text-[11px] file:mr-2 file:py-1 file:px-2 file:rounded file:border file:text-[11px] file:font-medium ${isDark ? 'text-zinc-300 file:bg-zinc-800 file:border-zinc-700 file:text-zinc-200' : 'text-gray-700 file:bg-white file:border-gray-300 file:text-gray-700'}`}
        />
      )}
      {refRevUploading && (
        <div className={`flex items-center gap-1.5 text-[10px] ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
          <Loader2 className="h-3 w-3 animate-spin" /> Subiendo referencia...
        </div>
      )}
    </div>
  );
  // Referencia que adjuntó Diseño al aprobar/rechazar (vive en la prueba).
  const renderReferenciaDiseno = (pruebaColorId: number | null | undefined) => {
    if (!pruebaColorId) return null;
    const pr = [prueba, ...(pruebasHermanas || [])].find(p => p.id === pruebaColorId);
    const url = (pr?.referencia || '').trim();
    if (!url) return null;
    return (
      <div className="flex items-center gap-2 flex-wrap">
        <a href={url} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border ${isDark ? 'text-amber-200 border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20' : 'text-amber-800 border-amber-300 bg-amber-50 hover:bg-amber-100'}`}>
          <FileImage className="h-3 w-3" /> Ver referencia de Diseño
        </a>
      </div>
    );
  };
  // Lightbox del arte de la prueba — Jos pidió preview + click para abrir
  // el visor grande (reutiliza el patrón del modal de galeria de artes).
  const [lightboxOpen, setLightboxOpen] = useState(false);
  // Jos 2026-11-27: lightbox para cards del batch Corrección — cada arte
  // rechazado tiene su propio archivo; este state guarda cuál arte (URL +
  // etiqueta) mostrar en grande cuando el revisor da clic en "Ver arte".
  const [lightboxArteBatch, setLightboxArteBatch] = useState<{ url: string; label: string } | null>(null);

  // Jos 2026-12-04: acordeones por articulo. Arrancan todos abiertos; el
  // usuario puede colapsar los que no quiere ver.
  const [carpetasColapsadas, setCarpetasColapsadas] = useState<Set<number>>(new Set());
  const toggleCarpetaColapsada = (id: number) => {
    setCarpetasColapsadas(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  // Reenvio inline — Jos 2026-10-12: cuando la tarea es Revisión Rechazada,
  // el creador puede re-subir arte sobre la misma prueba (NO crea v2).
  // Se expone un formulario dentro del mismo modalsito.
  const [showReenviarForm, setShowReenviarForm] = useState(false);
  const [reenviarFile, setReenviarFile] = useState<File | null>(null);
  const [reenviarUrl, setReenviarUrl] = useState<string | null>(null);
  // Jos 2026-10-12: enlace independiente para que coexista con archivo subido.
  const [reenviarEnlace, setReenviarEnlace] = useState('');
  const [reenviarNombre, setReenviarNombre] = useState(prueba.nombre_arte || '');
  const [reenviarNotas, setReenviarNotas] = useState(prueba.notas || '');
  const [reenviarError, setReenviarError] = useState<string | null>(null);
  const [reenviarUploading, setReenviarUploading] = useState(false);
  const queryClientLocal = useQueryClient();
  // Jos 2026-11-12: marcar Recepción como recibida (Finalizada).
  // No pasa por resolverTareaAsociada porque ese endpoint solo acepta
  // finalizar sobre 'Seguimiento Prueba de color'. Usamos el PATCH de
  // campanas directo y refrescamos las queries del drawer.
  const [recibiendoRecepcion, setRecibiendoRecepcion] = useState(false);
  const [showConfirmarRecibidas, setShowConfirmarRecibidas] = useState(false);
  const [cantidadRecibidasInput, setCantidadRecibidasInput] = useState<string>('');
  // Jos 2026-12-07: en Recepcion multi-arte capturamos cuantas se recibieron
  // POR ARTE. Map pruebaColorId -> string (permite vacio).
  const [cantidadesRecibidasPorArte, setCantidadesRecibidasPorArte] = useState<Map<number, string>>(new Map());
  useEffect(() => {
    if (!showConfirmarRecibidas) return;
    if (avisoImpresion && avisoImpresion.artes.length > 0) {
      const m = new Map<number, string>();
      for (const a of avisoImpresion.artes) {
        if (a.pruebaColorId != null) m.set(a.pruebaColorId, String(a.numImpresiones));
      }
      setCantidadesRecibidasPorArte(m);
    } else if (tarea.num_impresiones != null) {
      setCantidadRecibidasInput(String(tarea.num_impresiones));
    }
  }, [showConfirmarRecibidas, tarea.num_impresiones, avisoImpresion]);
  const setCantidadRecibidaArte = (pruebaId: number, valor: string) => {
    setCantidadesRecibidasPorArte(prev => {
      const next = new Map(prev);
      next.set(pruebaId, valor);
      return next;
    });
  };
  const handleMarcarRecibida = async (cantidad: number) => {
    const campaniaId = campaniaIdEfectivo;
    if (!campaniaId) return;
    setRecibiendoRecepcion(true);
    try {
      const evidenciaPrev = (() => {
        try { return tarea.evidencia ? JSON.parse(tarea.evidencia) : {}; } catch { return {}; }
      })();
      // Jos 2026-12-07: multi-arte. Calcular faltantes por arte desde el
      // map de cantidadesRecibidasPorArte. Si al menos un arte tiene
      // faltantes se crea tarea "Recepcion Faltantes" (tipo Recepcion con
      // evidencia.tipo='recepcion_faltantes' y faltantesPorArte[]), igual
      // al flujo del Gestor de Artes para no inventar un tipo nuevo.
      const esMultiArte = !!(avisoImpresion && avisoImpresion.artes.length > 0);
      let total = typeof tarea.num_impresiones === 'number' ? tarea.num_impresiones : null;
      let totalRecibidas = cantidad;
      let faltantesPorArte: Array<{ arte: string; cantidad: number }> = [];
      if (esMultiArte && avisoImpresion) {
        total = 0;
        totalRecibidas = 0;
        for (const a of avisoImpresion.artes) {
          if (a.pruebaColorId == null) continue;
          const sol = a.numImpresiones;
          const rec = Math.max(0, Number(cantidadesRecibidasPorArte.get(a.pruebaColorId) ?? sol));
          total += sol;
          totalRecibidas += rec;
          if (rec < sol && a.arte) {
            faltantesPorArte.push({ arte: a.arte, cantidad: sol - rec });
          }
        }
      }
      const evidenciaNueva = JSON.stringify({
        ...evidenciaPrev,
        num_recibidas: totalRecibidas,
        ...(esMultiArte ? { recibidasPorArte: Array.from(cantidadesRecibidasPorArte.entries()).map(([id, v]) => ({ pruebaColorId: id, cantidad: Number(v) || 0 })) } : {}),
      });
      // Jos 2026-11-30: terminal unificado 'Atendido' en los 3 flujos de
      // revisión de artes. Antes la Recepción se cerraba con 'Finalizada'
      // mientras el resto del flujo PC/RA/Gestor ya usaba 'Atendido'.
      await campanasService.updateTarea(campaniaId, tarea.id, {
        estatus: 'Atendido',
        evidencia: evidenciaNueva,
      });
      // Si hay faltantes (multi-arte) crear la Recepcion Faltantes.
      if (faltantesPorArte.length > 0 && total !== null && totalRecibidas < total) {
        const totalFaltantes = total - totalRecibidas;
        const detallesFaltantes = faltantesPorArte.map(f =>
          `- ${f.arte.split('/').pop() || 'Sin arte'}: ${f.cantidad}`
        ).join('\n');
        const identificador = `#${tarea.id}`;
        const evidenciaFaltantes = JSON.stringify({
          tipo: 'recepcion_faltantes',
          faltantesPorArte,
          totalFaltantes,
          ...(evidenciaPrev?.guia_pdf ? { guia_pdf: evidenciaPrev.guia_pdf } : {}),
        });
        try {
          await campanasService.createTarea(campaniaId, {
            titulo: `Recepción Faltantes - ${identificador}`,
            descripcion: `Tarea de recepción de impresiones faltantes.\n\nImpresiones solicitadas: ${totalFaltantes}\n\nDetalle por arte:\n${detallesFaltantes}\n\nPor favor registra la cantidad de impresiones recibidas.`,
            tipo: 'Recepción',
            asignado: tarea.asignado || undefined,
            id_asignado: tarea.id_asignado || undefined,
            ids_reservas: tarea.ids_reservas || undefined,
            evidencia: evidenciaFaltantes,
            contenido: tarea.contenido || undefined,
            num_impresiones: totalFaltantes,
          });
        } catch (e) {
          console.error('[pruebas-color] crear Recepción Faltantes falló:', e);
        }
      } else if (!esMultiArte && total !== null && cantidad < total) {
        // Single-arte legacy: comportamiento anterior (crear Recepcion
        // pendiente simple). Nos mantenemos compatibles con tareas viejas.
        const faltantes = total - cantidad;
        try {
          await campanasService.createTarea(campaniaId, {
            titulo: `Recepción pendiente — ${faltantes} impresión${faltantes === 1 ? '' : 'es'} por recibir`,
            descripcion: `Seguimiento de recepción de la tarea #${tarea.id}. Se recibieron ${cantidad} de ${total}; quedan ${faltantes} por recibir.`,
            tipo: 'Recepción',
            id_responsable: tarea.id_responsable || undefined,
            responsable: tarea.responsable || undefined,
            id_asignado: tarea.id_asignado || undefined,
            asignado: tarea.asignado || undefined,
            contenido: tarea.contenido || undefined,
            num_impresiones: faltantes,
          });
        } catch (e) {
          console.error('[pruebas-color] crear Recepción faltante falló:', e);
        }
      }
      queryClientLocal.invalidateQueries({ queryKey: ['tareas-campana', prueba.campania_id] });
      queryClientLocal.invalidateQueries({ queryKey: ['campanas', prueba.campania_id, 'tareas'] });
      queryClientLocal.invalidateQueries({ queryKey: ['pruebas-color', 'tareas', prueba.id] });
      queryClientLocal.invalidateQueries({ queryKey: ['pruebas-color', 'propuesta', prueba.propuesta_id] });
      queryClientLocal.invalidateQueries({ queryKey: ['pruebas-color'] });
      onClose();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'No se pudo marcar la recepción como recibida');
    } finally {
      setRecibiendoRecepcion(false);
    }
  };
  const reenviarMutation = useMutation({
    mutationFn: () => {
      const enlaceLimpio = reenviarEnlace.trim();
      if (!reenviarUrl && !enlaceLimpio) throw new Error('Sube un archivo o pega un link');
      if (enlaceLimpio && !esUrlValido(enlaceLimpio)) {
        throw new Error('El link del arte no es válido. Debe comenzar con http:// o https://');
      }
      return pruebasColorService.reenviar(prueba.id, {
        archivo: reenviarUrl || '',
        enlace_externo: enlaceLimpio || null,
        nombre_arte: reenviarNombre.trim() || undefined,
        notas: reenviarNotas.trim() || undefined,
      });
    },
    onSuccess: () => {
      queryClientLocal.invalidateQueries({ queryKey: ['pruebas-color', 'tareas', prueba.id] });
      queryClientLocal.invalidateQueries({ queryKey: ['pruebas-color'] });
      onClose();
    },
    onError: (e: Error) => setReenviarError(e.message),
  });
  const handleUploadReenviar = async (file: File) => {
    setReenviarError(null);
    setReenviarUploading(true);
    try {
      const res = await uploadsService.uploadFile(file, 'pruebas-color');
      setReenviarFile(file);
      setReenviarUrl(res.url);
    } catch (e) {
      setReenviarError(e instanceof Error ? e.message : 'Error al subir archivo');
      setReenviarFile(null);
      setReenviarUrl(null);
    } finally {
      setReenviarUploading(false);
    }
  };

  // Resolucion persistida en tarea.evidencia (back guarda motivoRechazo o
  // comentarioResolucion + resueltaPor + resueltaAt al atender la tarea).
  // Jos 2026-10-12: al reabrir una tarea ya resuelta se debe mostrar quien
  // la atendio, cuando y el motivo capturado.
  const resolucion = useMemo(() => {
    if (!tarea.evidencia) return null;
    try {
      const data = JSON.parse(tarea.evidencia);
      const motivo = data.motivoRechazo || data.comentarioResolucion || null;
      if (!motivo && !data.resueltaPor && !data.archivoAdjunto && !data.enlaceAdjunto) return null;
      return {
        motivo: typeof motivo === 'string' ? motivo : null,
        resueltaPor: data.resueltaPor || null,
        resueltaAt: data.resueltaAt || null,
        archivoAdjunto: typeof data.archivoAdjunto === 'string' ? data.archivoAdjunto : null,
        enlaceAdjunto: typeof data.enlaceAdjunto === 'string' ? data.enlaceAdjunto : null,
      };
    } catch { return null; }
  }, [tarea.evidencia]);

  // Jos 2026-11-27: `yaResuelta` decide qué footer se muestra.
  //  - En Impresión/Recepción, "Activo" / "En proceso" significa que YA se
  //    aceptó la tarea y ahora el siguiente paso es crear Recepción / marcar
  //    recibida (no Aprobar/Rechazar). Esos estatus son "ya resuelto" para
  //    efectos del footer: lleva al bloque que incluye "Crear recepción".
  //  - En Revisión/Seguimiento/Corrección "Activo" sigue siendo activo y el
  //    footer debe mostrar los botones Aprobar/Rechazar/Finalizar normales.
  const yaResuelta = (esImpresion || esRecepcion)
    ? tarea.estatus !== 'Pendiente'
    : !['pendiente', 'activo', 'en proceso'].includes((tarea.estatus || '').toLowerCase());
  const esRechazada = (tarea.estatus || '').toLowerCase().includes('rechaz');
  const esAtendidaOk = ['atendido', 'finalizada'].includes((tarea.estatus || '').toLowerCase());
  // Jos 2026-10-12: solo permitir editar/reenviar si la prueba sigue
  // 'rechazada'. Si ya se reenvio (prueba -> revision_artes) la tarea
  // vieja rechazada queda como registro historico y no es editable.
  const puedeReenviar = esRechazada && esRevision && prueba.estatus === 'rechazada' && esUltimaRevision && puedeCrear;

  // Jos 2026-12-07: funciones helper para renderizar cada card de arte.
  // Se declaran como closures para acceder a isDark / setLightboxArteBatch /
  // reenvioForms / etc. sin pasarlos como props. Se usan DENTRO de cada
  // acordeon (card de carpeta) para que los artes queden junto a su
  // articulo, y tambien en el flujo legacy (single-carpeta / sin carpeta).
  const renderArteSeguimientoCard = (arte: ArteSeguimiento, key: React.Key) => (
    <div
      key={key}
      className={`rounded-lg p-2.5 border space-y-1.5 ${isDark ? 'bg-zinc-900/40 border-zinc-700' : 'bg-white border-gray-200'}`}
    >
      <div className="flex items-start gap-2.5">
        {arte.arte && (
          <button
            type="button"
            onClick={() => setLightboxArteBatch({
              url: arte.arte!,
              label: `${arte.version ? `v${arte.version}` : ''}${arte.nombreArte ? ` · ${arte.nombreArte}` : ''}`.trim() || `Arte #${arte.pruebaColorId}`,
            })}
            className={`relative shrink-0 w-20 h-20 rounded-md overflow-hidden border transition-all group ${isDark ? 'border-zinc-700 bg-zinc-800 hover:border-emerald-500/60' : 'border-gray-300 bg-gray-50 hover:border-emerald-400'}`}
            title="Click para ver en grande"
          >
            <img src={arte.arte} alt={arte.nombreArte || ''} className="w-full h-full object-contain" />
            <div className={`absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity ${isDark ? 'bg-black/50' : 'bg-black/40'}`}>
              <Search className="h-4 w-4 text-white" />
            </div>
          </button>
        )}
        <div className={`text-[11px] font-semibold flex-1 min-w-0 ${isDark ? 'text-zinc-100' : 'text-gray-800'}`}>
          <div className="flex items-center gap-2 flex-wrap">
            <span>
              {arte.version ? `v${arte.version}` : ''}
              {arte.nombreArte ? ` · ${arte.nombreArte}` : ''}
              {!arte.version && !arte.nombreArte ? `Arte #${arte.pruebaColorId}` : ''}
            </span>
            {arte.arte && (
              <button
                type="button"
                onClick={() => setLightboxArteBatch({
                  url: arte.arte!,
                  label: `${arte.version ? `v${arte.version}` : ''}${arte.nombreArte ? ` · ${arte.nombreArte}` : ''}`.trim() || `Arte #${arte.pruebaColorId}`,
                })}
                className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded border transition-colors ${isDark ? 'border-emerald-500/50 text-emerald-200 bg-emerald-500/10 hover:bg-emerald-500/20' : 'border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100'}`}
              >
                <Search className="h-3 w-3" /> Ver arte
              </button>
            )}
                          {/* Jos 2026-12-15: arte sin archivo (solicitud mandada solo con
                              el enlace del cliente): mostrar el link para poder abrirlo. */}
                          {!arte.arte && (() => {
                            const pr = [prueba, ...(pruebasHermanas || [])].find(p => p.id === arte.pruebaColorId);
                            const link = pr?.enlace_externo || null;
                            if (!link) return null;
                            return (
                              <a
                                href={link}
                                target="_blank"
                                rel="noreferrer"
                                className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded border transition-colors ${isDark ? 'border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10' : 'border-cyan-300 text-cyan-700 hover:bg-cyan-50'}`}
                                title={link}
                              >
                                <ExternalLink className="h-3 w-3" /> Link del arte
                              </a>
                            );
                          })()}
          </div>
        </div>
      </div>
      {arte.motivoAprobacion && (
        <div>
          <div className={`text-[10px] uppercase tracking-wide font-semibold mb-0.5 ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>Nota de aprobación</div>
          <div className={`text-sm whitespace-pre-wrap ${isDark ? 'text-zinc-100' : 'text-gray-800'}`}>{arte.motivoAprobacion}</div>
        </div>
      )}
      {renderReferenciaDiseno(arte.pruebaColorId)}
      {(arte.aprobacionArchivo || arte.aprobacionEnlace) && (
        <div className="flex items-center gap-2 flex-wrap">
          {arte.aprobacionArchivo && (
            <a href={arte.aprobacionArchivo} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border ${isDark ? 'text-emerald-200 border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20' : 'text-emerald-800 border-emerald-300 bg-emerald-50 hover:bg-emerald-100'}`}>
              <FileImage className="h-3 w-3" /> Ver archivo
            </a>
          )}
          {arte.aprobacionEnlace && (
            <a href={arte.aprobacionEnlace} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border ${isDark ? 'text-cyan-200 border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20' : 'text-cyan-800 border-cyan-300 bg-cyan-50 hover:bg-cyan-100'}`}>
              <ExternalLink className="h-3 w-3" /> Abrir link
            </a>
          )}
        </div>
      )}
    </div>
  );

  const renderArteRechazoCard = (arte: ArteRechazado, key: React.Key) => (
    <div
      key={key}
      className={`rounded-lg p-2.5 border space-y-1.5 ${isDark ? 'bg-zinc-900/40 border-zinc-700' : 'bg-white border-gray-200'}`}
    >
      <div className={`flex items-start gap-2.5`}>
        {arte.arte && (
          <button
            type="button"
            onClick={() => setLightboxArteBatch({
              url: arte.arte!,
              label: `${arte.version ? `v${arte.version}` : ''}${arte.nombreArte ? ` · ${arte.nombreArte}` : ''}`.trim() || `Arte #${arte.pruebaColorId}`,
            })}
            className={`relative shrink-0 w-20 h-20 rounded-md overflow-hidden border transition-all group ${isDark ? 'border-zinc-700 bg-zinc-800 hover:border-fuchsia-500/60' : 'border-gray-300 bg-gray-50 hover:border-fuchsia-400'}`}
            title="Click para ver en grande"
          >
            <img
              src={arte.arte}
              alt={arte.nombreArte || `Arte #${arte.pruebaColorId}`}
              className="w-full h-full object-contain"
            />
            <div className={`absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity ${isDark ? 'bg-black/50' : 'bg-black/40'}`}>
              <Search className="h-4 w-4 text-white" />
            </div>
          </button>
        )}
        <div className="flex-1 min-w-0 space-y-1.5">
          <div className={`text-[11px] font-semibold flex items-center gap-2 flex-wrap ${isDark ? 'text-zinc-100' : 'text-gray-800'}`}>
            <span>
              {arte.version ? `v${arte.version}` : ''}
              {arte.nombreArte ? ` · ${arte.nombreArte}` : ''}
              {!arte.version && !arte.nombreArte ? `Arte #${arte.pruebaColorId}` : ''}
            </span>
            {arte.arte && (
              <button
                type="button"
                onClick={() => setLightboxArteBatch({
                  url: arte.arte!,
                  label: `${arte.version ? `v${arte.version}` : ''}${arte.nombreArte ? ` · ${arte.nombreArte}` : ''}`.trim() || `Arte #${arte.pruebaColorId}`,
                })}
                className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded border transition-colors ${isDark ? 'border-fuchsia-500/50 text-fuchsia-200 bg-fuchsia-500/10 hover:bg-fuchsia-500/20' : 'border-fuchsia-300 text-fuchsia-700 bg-fuchsia-50 hover:bg-fuchsia-100'}`}
              >
                <Search className="h-3 w-3" /> Ver arte
              </button>
            )}
                          {/* Jos 2026-12-15: arte sin archivo (solicitud mandada solo con
                              el enlace del cliente): mostrar el link para poder abrirlo. */}
                          {!arte.arte && (() => {
                            const pr = [prueba, ...(pruebasHermanas || [])].find(p => p.id === arte.pruebaColorId);
                            const link = pr?.enlace_externo || null;
                            if (!link) return null;
                            return (
                              <a
                                href={link}
                                target="_blank"
                                rel="noreferrer"
                                className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded border transition-colors ${isDark ? 'border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10' : 'border-cyan-300 text-cyan-700 hover:bg-cyan-50'}`}
                                title={link}
                              >
                                <ExternalLink className="h-3 w-3" /> Link del arte
                              </a>
                            );
                          })()}
          </div>
        </div>
      </div>
      {/* Jos 2026-12-15: notas del arte (las de la solicitud y las de
          correcciones anteriores) también se ven en la Corrección. */}
      {(() => {
        const pr = [prueba, ...(pruebasHermanas || [])].find(p => p.id === arte.pruebaColorId);
        const notasArte = (pr?.notas || '').trim();
        if (!notasArte) return null;
        return (
          <div>
            <div className={`text-[10px] uppercase tracking-wide font-semibold mb-0.5 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>Notas del arte</div>
            <div className={`text-[11px] whitespace-pre-wrap ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>{notasArte}</div>
          </div>
        );
      })()}
      {arte.motivo && (
        <div>
          <div className={`text-[10px] uppercase tracking-wide font-semibold mb-0.5 ${isDark ? 'text-red-300' : 'text-red-700'}`}>Motivo del rechazo</div>
          <div className={`text-sm whitespace-pre-wrap ${isDark ? 'text-zinc-100' : 'text-gray-800'}`}>{arte.motivo}</div>
        </div>
      )}
      {renderReferenciaDiseno(arte.pruebaColorId)}
      {(arte.archivoAdjunto || arte.enlaceAdjunto) && (
        <div className="space-y-1">
          <div className={`text-[10px] uppercase tracking-wide font-semibold ${isDark ? 'text-red-300' : 'text-red-700'}`}>Referencias</div>
          <div className="flex items-center gap-2 flex-wrap">
            {arte.archivoAdjunto && (
              <a href={arte.archivoAdjunto} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border ${isDark ? 'text-fuchsia-200 border-fuchsia-500/40 bg-fuchsia-500/10 hover:bg-fuchsia-500/20' : 'text-fuchsia-800 border-fuchsia-300 bg-fuchsia-50 hover:bg-fuchsia-100'}`}>
                <FileImage className="h-3 w-3" /> Ver archivo
              </a>
            )}
            {arte.enlaceAdjunto && (
              <a href={arte.enlaceAdjunto} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border ${isDark ? 'text-cyan-200 border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20' : 'text-cyan-800 border-cyan-300 bg-cyan-50 hover:bg-cyan-100'}`}>
                <ExternalLink className="h-3 w-3" /> Abrir link
              </a>
            )}
          </div>
        </div>
      )}
      {arte.pruebaColorId && !reenvioForms.has(arte.pruebaColorId) && !tareaYaCerrada && (
        <button
          onClick={() => openReenvio(arte.pruebaColorId!, arte.nombreArte || '')}
          className={`mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${isDark ? 'border-fuchsia-500/60 text-fuchsia-100 bg-fuchsia-500/20 hover:bg-fuchsia-500/30' : 'border-fuchsia-400 text-fuchsia-800 bg-fuchsia-50 hover:bg-fuchsia-100'}`}
        >
          <Upload className="h-3.5 w-3.5" /> Realizar corrección
        </button>
      )}
      {arte.pruebaColorId && reenvioForms.has(arte.pruebaColorId) && (() => {
        const pid = arte.pruebaColorId!;
        const f = reenvioForms.get(pid)!;
        return (
          <div className={`mt-3 rounded-lg border p-3 space-y-3 ${isDark ? 'bg-zinc-900/70 border-fuchsia-500/40' : 'bg-fuchsia-50/60 border-fuchsia-300'}`}>
            <div className={`text-xs font-semibold flex items-center justify-between gap-2 ${isDark ? 'text-fuchsia-200' : 'text-fuchsia-800'}`}>
              <span className="flex items-center gap-1.5">
                <Upload className="h-3.5 w-3.5" /> Subir nueva versión del arte
              </span>
              <button
                type="button"
                onClick={() => closeReenvio(pid)}
                disabled={reenvioGuardando}
                className={`text-[11px] font-medium ${isDark ? 'text-zinc-400 hover:text-zinc-200' : 'text-gray-500 hover:text-gray-700'}`}
              >
                Quitar
              </button>
            </div>
            <div>
              <label className={`block text-[11px] font-medium mb-1 ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>Nombre del arte</label>
              <input
                type="text"
                value={f.nombre}
                onChange={(e) => updateReenvio(pid, { nombre: e.target.value })}
                placeholder={arte.nombreArte || 'Nombre'}
                disabled={reenvioGuardando}
                className={`w-full text-xs rounded border px-2 py-1.5 ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-medium mb-1 ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>Archivo nuevo (JPG/PNG/MP4, opcional)</label>
              <input
                type="file"
                accept="image/jpeg,image/png,video/mp4,.jpg,.jpeg,.png,.mp4"
                disabled={f.subiendo || reenvioGuardando}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) subirReenvioArchivo(pid, file);
                }}
                className={`block text-xs ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}
              />
              {f.subiendo && (
                <div className={`text-[11px] mt-1 flex items-center gap-1 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                  <Loader2 className="h-3 w-3 animate-spin" /> Subiendo…
                </div>
              )}
              {f.archivoNombre && !f.subiendo && (
                <div className={`text-[11px] mt-1 ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>
                  Archivo cargado: {f.archivoNombre}
                </div>
              )}
            </div>
            <div>
              <label className={`block text-[11px] font-medium mb-1 ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>O pega un link (Drive, Dropbox, etc.)</label>
              <input
                type="url"
                value={f.enlace}
                onChange={(e) => updateReenvio(pid, { enlace: e.target.value })}
                placeholder="https://..."
                disabled={reenvioGuardando}
                className={`w-full text-xs rounded border px-2 py-1.5 ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
            <div>
              <label className={`block text-[11px] font-medium mb-1 ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>Nota para Diseño (opcional)</label>
              <textarea
                rows={2}
                value={f.nota}
                onChange={(e) => updateReenvio(pid, { nota: e.target.value })}
                placeholder="Ej. Ya actualicé los artes en el link del cliente, favor de revisar de nuevo"
                disabled={reenvioGuardando}
                className={`w-full text-xs rounded border px-2 py-1.5 resize-none ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100' : 'bg-white border-gray-300 text-gray-900'}`}
              />
            </div>
            {f.error && (
              <div className={`text-[11px] rounded px-2 py-1.5 ${isDark ? 'bg-red-500/15 text-red-200' : 'bg-red-50 text-red-700'}`}>
                {f.error}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-2xl rounded-xl border shadow-2xl flex flex-col max-h-[92dvh] max-lg:landscape:h-[100dvh] max-lg:landscape:max-h-[100dvh] max-lg:landscape:rounded-none max-lg:landscape:mx-0 ${isDark ? 'bg-zinc-900 border-zinc-700 text-zinc-100' : 'bg-white border-gray-200 text-gray-900'}`}
      >
        {/* Header */}
        <div className={`shrink-0 px-5 py-3 flex items-start justify-between gap-3 border-b ${isDark ? 'border-zinc-800' : 'border-gray-200'}`}>
          <div className="flex-1 min-w-0">
            <div className={`text-[10px] uppercase tracking-wide font-semibold ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-700'}`}>
              {yaResuelta ? 'Detalle de la tarea' : 'Atender tarea'}
            </div>
            <div className="text-base font-semibold mt-0.5">
              {esRevision ? 'Revisión de artes' : esSeguimiento ? (esRevisionAnticipada ? 'Seguimiento Revisión Anticipada' : 'Seguimiento Prueba de color') : tarea.tipo}
            </div>
            <div className={`text-[11px] mt-0.5 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
              Tarea #{tarea.id} · {tarea.estatus || 'Sin estado'}
            </div>
          </div>
          <button
            onClick={onClose}
            className={`shrink-0 p-1 rounded transition-colors ${isDark ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-100'}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body (scrolleable para que crezca sin desbordar) */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Jos 2026-12-04: bloque de carpetas. Una tarea batch puede
              abarcar N carpetas (artículos distintos). Renderizamos una card
              por cada carpeta con su nombre + enlaces + botón de descarga.
              El botón descarga filtra los artes por carpetaId. Para tareas
              de Impresión/Recepción (que solo gestionan 1 arte principal) el
              botón baja ese arte asignado a la carpeta correspondiente. */}
          {carpetasInfo.length > 0 && (
            <div className="space-y-2">
              {carpetasInfo.map(c => {
                const colapsada = carpetasColapsadas.has(c.id);
                return (
                <div key={c.id} className={`rounded-lg border ${isDark ? 'bg-fuchsia-500/5 border-fuchsia-500/30' : 'bg-fuchsia-50/60 border-fuchsia-200'}`}>
                  {/* Header del acordeon — click en cualquier parte toggle;
                      el boton Descargar vive al lado y no propaga el click. */}
                  <button
                    type="button"
                    onClick={() => toggleCarpetaColapsada(c.id)}
                    className={`w-full px-3 py-2.5 flex items-center gap-2 flex-wrap justify-between text-left ${colapsada ? '' : 'border-b'} ${isDark ? 'border-fuchsia-500/20' : 'border-fuchsia-200'}`}
                  >
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-600'} ${colapsada ? '-rotate-90' : ''}`} />
                      <span className={`text-xs font-semibold truncate ${isDark ? 'text-fuchsia-100' : 'text-fuchsia-900'}`}>{c.nombre}</span>
                    </div>
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={async (e) => {
                        e.stopPropagation();
                        const artes: Array<{ id?: number; archivo: string; nombre_arte: string | null; version?: number | null }> = [];
                        if (avisoSeguimiento && avisoSeguimiento.artes.length > 0) {
                          for (const a of avisoSeguimiento.artes) {
                            if (a.arte && a.carpetaId === c.id) artes.push({ id: a.pruebaColorId ?? undefined, archivo: a.arte, nombre_arte: a.nombreArte, version: a.version });
                          }
                        } else if (avisoRechazo && avisoRechazo.artes.length > 0) {
                          for (const a of avisoRechazo.artes) {
                            if (a.arte && a.carpetaId === c.id) artes.push({ id: a.pruebaColorId ?? undefined, archivo: a.arte, nombre_arte: a.nombreArte, version: a.version });
                          }
                        } else if (prueba.archivo) {
                          artes.push({ id: prueba.id, archivo: prueba.archivo, nombre_arte: prueba.nombre_arte, version: prueba.version });
                        }
                        if (artes.length === 0) { alert('No hay artes de este artículo para descargar.'); return; }
                        try {
                          await pruebasColorService.descargarArtesDeCarpeta(c.nombre, artes);
                        } catch (err) {
                          alert(err instanceof Error ? err.message : 'Error al descargar ZIP');
                        }
                      }}
                      className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border shrink-0 cursor-pointer ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-200 hover:bg-zinc-700' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                      title="Descargar ZIP con los artes de este artículo"
                    >
                      <Download className="h-3 w-3" /> Descargar
                    </span>
                  </button>
                  {!colapsada && (
                    <div className="px-3 py-2 space-y-1">
                      <div className="grid grid-cols-1 gap-1 text-[11px]">
                        {mostrarEnlaceCliente && (
                          <div>
                            <span className={`text-[10px] uppercase tracking-wide font-semibold mr-1 ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>Cliente:</span>
                            {c.enlaceCliente ? (
                              <a href={c.enlaceCliente} target="_blank" rel="noreferrer" className={`underline truncate inline-block max-w-[400px] align-middle ${isDark ? 'text-fuchsia-300 hover:text-fuchsia-100' : 'text-fuchsia-700 hover:text-fuchsia-900'}`} title={c.enlaceCliente}>
                                {c.enlaceCliente}
                              </a>
                            ) : (
                              <span className={`italic ${isDark ? 'text-zinc-500' : 'text-gray-400'}`}>(sin enlace del cliente)</span>
                            )}
                          </div>
                        )}
                        <div>
                          <span className={`text-[10px] uppercase tracking-wide font-semibold mr-1 ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>Interno:</span>
                          {c.enlaceInterno ? (
                            <a href={c.enlaceInterno} target="_blank" rel="noreferrer" className={`underline truncate inline-block max-w-[400px] align-middle ${isDark ? 'text-fuchsia-300 hover:text-fuchsia-100' : 'text-fuchsia-700 hover:text-fuchsia-900'}`} title={c.enlaceInterno}>
                              {c.enlaceInterno}
                            </a>
                          ) : (
                            <span className={`italic ${isDark ? 'text-zinc-500' : 'text-gray-400'}`}>(sin enlace interno)</span>
                          )}
                        </div>
                      </div>
                      {/* Jos 2026-12-07: Artes del articulo DENTRO del
                          acordeon. Los enlaces y los artes van juntos; el
                          bloque global de "N ARTES APROBADOS/RECHAZADOS"
                          deja de pintar sus cards cuando hay multi-carpeta
                          (ver abajo). */}
                      {(() => {
                        const artesSeg = avisoSeguimiento
                          ? avisoSeguimiento.artes.filter(a => a.carpetaId === c.id)
                          : [];
                        const artesRech = avisoRechazo
                          ? avisoRechazo.artes.filter(a => a.carpetaId === c.id)
                          : [];
                        const artesImp = avisoImpresion
                          ? avisoImpresion.artes.filter(a => a.carpetaId === c.id)
                          : [];
                        if (artesSeg.length === 0 && artesRech.length === 0 && artesImp.length === 0) return null;
                        const tipoLabel = tarea.tipo === 'Recepción' ? 'Impresiones a recibir' : 'Impresiones solicitadas';
                        return (
                          <div className="mt-2 space-y-2">
                            {artesSeg.length > 0 && (
                              <div className={`rounded-lg border p-2 space-y-2 ${isDark ? 'bg-emerald-500/5 border-emerald-500/30' : 'bg-emerald-50/70 border-emerald-200'}`}>
                                <div className={`text-[11px] font-semibold uppercase tracking-wide flex items-center gap-1.5 ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>
                                  <CheckCircle2 className="h-3 w-3" />
                                  {artesSeg.length} {artesSeg.length === 1 ? 'arte aprobado' : 'artes aprobados'}
                                </div>
                                {artesSeg.map((arte, idx) => renderArteSeguimientoCard(arte, arte.pruebaColorId ?? `s-${c.id}-${idx}`))}
                              </div>
                            )}
                            {artesRech.length > 0 && (
                              <div className={`rounded-lg border p-2 space-y-2 ${isDark ? 'bg-red-500/5 border-red-500/30' : 'bg-red-50/70 border-red-200'}`}>
                                <div className={`text-[11px] font-semibold uppercase tracking-wide flex items-center gap-1.5 ${isDark ? 'text-red-300' : 'text-red-700'}`}>
                                  <AlertCircle className="h-3 w-3" />
                                  {artesRech.length} {artesRech.length === 1 ? 'arte rechazado' : 'artes rechazados'}
                                </div>
                                {artesRech.map((arte, idx) => renderArteRechazoCard(arte, arte.pruebaColorId ?? `r-${c.id}-${idx}`))}
                              </div>
                            )}
                            {/* Jos 2026-12-07: artes de Impresion/Recepcion
                                multi-arte, agrupados dentro del acordeon
                                por carpeta. Pinta thumb, nombre, y #
                                impresiones de cada arte. */}
                            {artesImp.length > 0 && (
                              <div className={`rounded-lg border p-2 space-y-2 ${isDark ? 'bg-indigo-500/5 border-indigo-500/30' : 'bg-indigo-50/70 border-indigo-200'}`}>
                                <div className={`text-[11px] font-semibold uppercase tracking-wide flex items-center gap-1.5 ${isDark ? 'text-indigo-300' : 'text-indigo-700'}`}>
                                  <Printer className="h-3 w-3" />
                                  {artesImp.length} {artesImp.length === 1 ? 'arte' : 'artes'} · {tipoLabel.toLowerCase()}
                                </div>
                                {artesImp.map((arte, idx) => (
                                  <div
                                    key={arte.pruebaColorId ?? `i-${c.id}-${idx}`}
                                    className={`rounded-lg p-2 border flex items-start gap-2.5 ${isDark ? 'bg-zinc-900/40 border-zinc-700' : 'bg-white border-gray-200'}`}
                                  >
                                    {arte.arte && (
                                      <button
                                        type="button"
                                        onClick={() => setLightboxArteBatch({
                                          url: arte.arte!,
                                          label: `${arte.version ? `v${arte.version}` : ''}${arte.nombreArte ? ` · ${arte.nombreArte}` : ''}`.trim() || `Arte #${arte.pruebaColorId}`,
                                        })}
                                        className={`relative shrink-0 w-14 h-14 rounded border overflow-hidden ${isDark ? 'border-zinc-700 bg-zinc-800' : 'border-gray-300 bg-gray-50'}`}
                                        title="Ver arte en grande"
                                      >
                                        <img src={arte.arte} alt={arte.nombreArte || ''} className="w-full h-full object-contain" />
                                      </button>
                                    )}
                                    <div className="flex-1 min-w-0 space-y-1">
                                      <div className={`text-[11px] font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>
                                        {arte.version ? `v${arte.version}` : ''}
                                        {arte.nombreArte ? ` · ${arte.nombreArte}` : ''}
                                        {!arte.version && !arte.nombreArte ? `Arte #${arte.pruebaColorId}` : ''}
                                      </div>
                                      <div className={`text-[10px] ${isDark ? 'text-indigo-200' : 'text-indigo-700'}`}>
                                        {tipoLabel}: <span className="font-semibold">{arte.numImpresiones}</span>
                                      </div>
                                      {arte.arte && (
                                        <a
                                          href={arte.arte}
                                          target="_blank"
                                          rel="noreferrer"
                                          download={arte.nombreArte || `arte-${arte.pruebaColorId}`}
                                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${isDark ? 'border-emerald-500/50 text-emerald-100 bg-emerald-500/10 hover:bg-emerald-500/20' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'}`}
                                        >
                                          <Download className="h-3 w-3" /> Descargar arte
                                        </a>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          )}

          {/* Jos 2026-12-07: Impresion/Recepcion multi-arte sin carpetas —
              fallback cuando la tarea no guardo carpetas[] en contenido.
              Pinta la lista plana de artes para no dejar al usuario viendo
              solo el representante. Cuando SI hay carpetas, los artes salen
              dentro de cada acordeon y este bloque queda oculto. */}
          {carpetasInfo.length === 0 && avisoImpresion && avisoImpresion.artes.length > 0 && (
            <div className={`rounded-xl p-3 border space-y-3 ${isDark ? 'bg-indigo-500/5 border-indigo-500/30' : 'bg-indigo-50/70 border-indigo-200'}`}>
              <div className={`text-xs font-semibold uppercase tracking-wider flex items-center gap-2 ${isDark ? 'text-indigo-300' : 'text-indigo-700'}`}>
                <Printer className="h-3.5 w-3.5" />
                {avisoImpresion.artes.length} {avisoImpresion.artes.length === 1 ? 'arte' : 'artes'} · {tarea.tipo === 'Recepción' ? 'impresiones a recibir' : 'impresiones solicitadas'}
              </div>
              <div className="space-y-2">
                {avisoImpresion.artes.map((arte, idx) => (
                  <div
                    key={arte.pruebaColorId ?? idx}
                    className={`rounded-lg p-2.5 border flex items-start gap-2.5 ${isDark ? 'bg-zinc-900/40 border-zinc-700' : 'bg-white border-gray-200'}`}
                  >
                    {arte.arte && (
                      <button
                        type="button"
                        onClick={() => setLightboxArteBatch({
                          url: arte.arte!,
                          label: `${arte.version ? `v${arte.version}` : ''}${arte.nombreArte ? ` · ${arte.nombreArte}` : ''}`.trim() || `Arte #${arte.pruebaColorId}`,
                        })}
                        className={`relative shrink-0 w-16 h-16 rounded border overflow-hidden ${isDark ? 'border-zinc-700 bg-zinc-800' : 'border-gray-300 bg-gray-50'}`}
                        title="Ver arte en grande"
                      >
                        <img src={arte.arte} alt={arte.nombreArte || ''} className="w-full h-full object-contain" />
                      </button>
                    )}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className={`text-xs font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>
                        {arte.version ? `v${arte.version}` : ''}
                        {arte.nombreArte ? ` · ${arte.nombreArte}` : ''}
                        {!arte.version && !arte.nombreArte ? `Arte #${arte.pruebaColorId}` : ''}
                      </div>
                      <div className={`text-[11px] ${isDark ? 'text-indigo-200' : 'text-indigo-700'}`}>
                        {tarea.tipo === 'Recepción' ? 'Impresiones a recibir' : 'Impresiones solicitadas'}: <span className="font-semibold">{arte.numImpresiones}</span>
                      </div>
                      {arte.arte && (
                        <a
                          href={arte.arte}
                          target="_blank"
                          rel="noreferrer"
                          download={arte.nombreArte || `arte-${arte.pruebaColorId}`}
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${isDark ? 'border-emerald-500/50 text-emerald-100 bg-emerald-500/10 hover:bg-emerald-500/20' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'}`}
                        >
                          <Download className="h-3 w-3" /> Descargar arte
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Jos 2026-11-27: Seguimiento batch — lista de N artes aprobados.
              Al Finalizar la tarea, el back aprueba las N pruebas de una vez
              (onFinalizarTareaSeguimiento itera pruebaColorIds).
              Jos 2026-12-07: cuando hay acordeones por articulo este bloque
              global queda oculto porque los artes ya salen dentro de cada
              acordeon; asi se evita la duplicacion. */}
          {carpetasInfo.length === 0 && avisoSeguimiento && avisoSeguimiento.artes.length > 0 && (
            <div className={`rounded-xl p-3 border space-y-3 ${isDark ? 'bg-emerald-500/5 border-emerald-500/30' : 'bg-emerald-50/70 border-emerald-200'}`}>
              <div className={`text-xs font-semibold uppercase tracking-wider flex items-center gap-2 ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>
                <CheckCircle2 className="h-3.5 w-3.5" />
                {avisoSeguimiento.artes.length} artes aprobados — listos para proveedor
              </div>
              <div className="space-y-2">
                {/* Jos 2026-12-04: en multi-carpeta los artes se agrupan por
                    carpeta con un sub-header, para que Diseño/asesor vea de
                    un vistazo qué arte pertenece a qué artículo. */}
                {[...avisoSeguimiento.artes].sort((a, b) => (a.carpetaId ?? 0) - (b.carpetaId ?? 0)).map((arte, idx, arr) => {
                  const multiCarpeta = carpetasInfo.length > 1;
                  const esInicioGrupo = multiCarpeta && (idx === 0 || arr[idx - 1].carpetaId !== arte.carpetaId);
                  const carpetaDeEste = carpetasInfo.find(c => c.id === arte.carpetaId);
                  return (
                  <Fragment key={arte.pruebaColorId ?? idx}>
                  {esInicioGrupo && carpetaDeEste && (
                    <div className={`flex items-center gap-1.5 pt-1 first:pt-0 ${isDark ? 'text-emerald-200' : 'text-emerald-800'}`}>
                      <span className="text-[11px] font-semibold">{carpetaDeEste.nombre}</span>
                    </div>
                  )}
                  <div
                    className={`rounded-lg p-2.5 border space-y-1.5 ${isDark ? 'bg-zinc-900/40 border-zinc-700' : 'bg-white border-gray-200'}`}
                  >
                    <div className="flex items-start gap-2.5">
                      {/* Miniatura clicable — Jos 2026-11-27: en batch cada arte
                          tiene su propio preview + boton "Ver arte" que abre el
                          lightbox independiente. */}
                      {arte.arte && (
                        <button
                          type="button"
                          onClick={() => setLightboxArteBatch({
                            url: arte.arte!,
                            label: `${arte.version ? `v${arte.version}` : ''}${arte.nombreArte ? ` · ${arte.nombreArte}` : ''}`.trim() || `Arte #${arte.pruebaColorId}`,
                          })}
                          className={`relative shrink-0 w-20 h-20 rounded-md overflow-hidden border transition-all group ${isDark ? 'border-zinc-700 bg-zinc-800 hover:border-emerald-500/60' : 'border-gray-300 bg-gray-50 hover:border-emerald-400'}`}
                          title="Click para ver en grande"
                        >
                          <img src={arte.arte} alt={arte.nombreArte || ''} className="w-full h-full object-contain" />
                          <div className={`absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity ${isDark ? 'bg-black/50' : 'bg-black/40'}`}>
                            <Search className="h-4 w-4 text-white" />
                          </div>
                        </button>
                      )}
                      <div className={`text-[11px] font-semibold flex-1 min-w-0 ${isDark ? 'text-zinc-100' : 'text-gray-800'}`}>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span>
                            {arte.version ? `v${arte.version}` : ''}
                            {arte.nombreArte ? ` · ${arte.nombreArte}` : ''}
                            {!arte.version && !arte.nombreArte ? `Arte #${arte.pruebaColorId}` : ''}
                          </span>
                          {arte.arte && (
                            <button
                              type="button"
                              onClick={() => setLightboxArteBatch({
                                url: arte.arte!,
                                label: `${arte.version ? `v${arte.version}` : ''}${arte.nombreArte ? ` · ${arte.nombreArte}` : ''}`.trim() || `Arte #${arte.pruebaColorId}`,
                              })}
                              className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded border transition-colors ${isDark ? 'border-emerald-500/50 text-emerald-200 bg-emerald-500/10 hover:bg-emerald-500/20' : 'border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100'}`}
                            >
                              <Search className="h-3 w-3" /> Ver arte
                            </button>
                          )}
                          {/* Jos 2026-12-15: arte sin archivo (solicitud mandada solo con
                              el enlace del cliente): mostrar el link para poder abrirlo. */}
                          {!arte.arte && (() => {
                            const pr = [prueba, ...(pruebasHermanas || [])].find(p => p.id === arte.pruebaColorId);
                            const link = pr?.enlace_externo || null;
                            if (!link) return null;
                            return (
                              <a
                                href={link}
                                target="_blank"
                                rel="noreferrer"
                                className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded border transition-colors ${isDark ? 'border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10' : 'border-cyan-300 text-cyan-700 hover:bg-cyan-50'}`}
                                title={link}
                              >
                                <ExternalLink className="h-3 w-3" /> Link del arte
                              </a>
                            );
                          })()}
                        </div>
                      </div>
                    </div>
                    {arte.motivoAprobacion && (
                      <div>
                        <div className={`text-[10px] uppercase tracking-wide font-semibold mb-0.5 ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>Nota de aprobación</div>
                        <div className={`text-sm whitespace-pre-wrap ${isDark ? 'text-zinc-100' : 'text-gray-800'}`}>{arte.motivoAprobacion}</div>
                      </div>
                    )}
                    {renderReferenciaDiseno(arte.pruebaColorId)}
                    {(arte.aprobacionArchivo || arte.aprobacionEnlace) && (
                      <div className="flex items-center gap-2 flex-wrap">
                        {arte.aprobacionArchivo && (
                          <a href={arte.aprobacionArchivo} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border ${isDark ? 'text-emerald-200 border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20' : 'text-emerald-800 border-emerald-300 bg-emerald-50 hover:bg-emerald-100'}`}>
                            <FileImage className="h-3 w-3" /> Ver archivo
                          </a>
                        )}
                        {arte.aprobacionEnlace && (
                          <a href={arte.aprobacionEnlace} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border ${isDark ? 'text-cyan-200 border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20' : 'text-cyan-800 border-cyan-300 bg-cyan-50 hover:bg-cyan-100'}`}>
                            <ExternalLink className="h-3 w-3" /> Abrir link
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                  </Fragment>
                  );
                })}
              </div>
            </div>
          )}

          {/* Jos 2026-11-27: aviso de arte(s) rechazado(s). Soporta 1 o N artes:
              pinta una card por cada arte con su motivo, referencias y botón
              "Subir nueva versión" propio. */}
          {/* Jos 2026-12-07: cuando hay acordeones por articulo este bloque
              global queda oculto porque los artes ya salen dentro de cada
              acordeon; el aviso "ya atendida" y el boton global de "Guardar
              y enviar los N artes" se renderizan abajo por separado. */}
          {carpetasInfo.length === 0 && avisoRechazo && avisoRechazo.artes.length > 0 && (
            <div className={`rounded-xl p-3 border space-y-3 ${isDark ? 'bg-red-500/5 border-red-500/30' : 'bg-red-50/70 border-red-200'}`}>
              <div className={`text-xs font-semibold uppercase tracking-wider flex items-center gap-2 ${isDark ? 'text-red-300' : 'text-red-700'}`}>
                <AlertCircle className="h-3.5 w-3.5" />
                {avisoRechazo.artes.length === 1 ? 'Prueba de color rechazada' : `${avisoRechazo.artes.length} artes rechazados`}
              </div>
              {tareaYaCerrada && (
                <div className={`text-[11px] rounded-md px-2.5 py-2 ${isDark ? 'bg-zinc-900/70 text-zinc-200 border border-zinc-700' : 'bg-white text-gray-700 border border-gray-200'}`}>
                  Esta corrección ya fue atendida (<span className="font-semibold">{tarea.estatus}</span>). La nueva versión del arte ya se envió a Diseño; para ver el estado actual consulta la tarea de Revisión de artes nueva en el drawer de la prueba.
                </div>
              )}
              <div className="space-y-2">
                {/* Jos 2026-12-04: agrupar visualmente por carpeta con sub-header. */}
                {[...avisoRechazo.artes].sort((a, b) => (a.carpetaId ?? 0) - (b.carpetaId ?? 0)).map((arte, idx, arr) => {
                  const multiCarpeta = carpetasInfo.length > 1;
                  const esInicioGrupo = multiCarpeta && (idx === 0 || arr[idx - 1].carpetaId !== arte.carpetaId);
                  const carpetaDeEste = carpetasInfo.find(c => c.id === arte.carpetaId);
                  return (
                  <Fragment key={arte.pruebaColorId ?? idx}>
                  {esInicioGrupo && carpetaDeEste && (
                    <div className={`flex items-center gap-1.5 pt-1 first:pt-0 ${isDark ? 'text-red-200' : 'text-red-800'}`}>
                      <span className="text-[11px] font-semibold">{carpetaDeEste.nombre}</span>
                    </div>
                  )}
                  <div
                    className={`rounded-lg p-2.5 border space-y-1.5 ${isDark ? 'bg-zinc-900/40 border-zinc-700' : 'bg-white border-gray-200'}`}
                  >
                    <div className={`flex items-start gap-2.5`}>
                      {/* Preview del arte rechazado — Jos 2026-11-27: una
                          miniatura clicable por card para distinguir visualmente
                          cada arte en el batch. Click abre el lightbox. */}
                      {arte.arte && (
                        <button
                          type="button"
                          onClick={() => setLightboxArteBatch({
                            url: arte.arte!,
                            label: `${arte.version ? `v${arte.version}` : ''}${arte.nombreArte ? ` · ${arte.nombreArte}` : ''}`.trim() || `Arte #${arte.pruebaColorId}`,
                          })}
                          className={`relative shrink-0 w-20 h-20 rounded-md overflow-hidden border transition-all group ${isDark ? 'border-zinc-700 bg-zinc-800 hover:border-fuchsia-500/60' : 'border-gray-300 bg-gray-50 hover:border-fuchsia-400'}`}
                          title="Click para ver en grande"
                        >
                          <img
                            src={arte.arte}
                            alt={arte.nombreArte || `Arte #${arte.pruebaColorId}`}
                            className="w-full h-full object-contain"
                          />
                          <div className={`absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity ${isDark ? 'bg-black/50' : 'bg-black/40'}`}>
                            <Search className="h-4 w-4 text-white" />
                          </div>
                        </button>
                      )}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className={`text-[11px] font-semibold flex items-center gap-2 flex-wrap ${isDark ? 'text-zinc-100' : 'text-gray-800'}`}>
                          <span>
                            {arte.version ? `v${arte.version}` : ''}
                            {arte.nombreArte ? ` · ${arte.nombreArte}` : ''}
                            {!arte.version && !arte.nombreArte ? `Arte #${arte.pruebaColorId}` : ''}
                          </span>
                          {arte.arte && (
                            <button
                              type="button"
                              onClick={() => setLightboxArteBatch({
                                url: arte.arte!,
                                label: `${arte.version ? `v${arte.version}` : ''}${arte.nombreArte ? ` · ${arte.nombreArte}` : ''}`.trim() || `Arte #${arte.pruebaColorId}`,
                              })}
                              className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded border transition-colors ${isDark ? 'border-fuchsia-500/50 text-fuchsia-200 bg-fuchsia-500/10 hover:bg-fuchsia-500/20' : 'border-fuchsia-300 text-fuchsia-700 bg-fuchsia-50 hover:bg-fuchsia-100'}`}
                            >
                              <Search className="h-3 w-3" /> Ver arte
                            </button>
                          )}
                          {/* Jos 2026-12-15: arte sin archivo (solicitud mandada solo con
                              el enlace del cliente): mostrar el link para poder abrirlo. */}
                          {!arte.arte && (() => {
                            const pr = [prueba, ...(pruebasHermanas || [])].find(p => p.id === arte.pruebaColorId);
                            const link = pr?.enlace_externo || null;
                            if (!link) return null;
                            return (
                              <a
                                href={link}
                                target="_blank"
                                rel="noreferrer"
                                className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded border transition-colors ${isDark ? 'border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10' : 'border-cyan-300 text-cyan-700 hover:bg-cyan-50'}`}
                                title={link}
                              >
                                <ExternalLink className="h-3 w-3" /> Link del arte
                              </a>
                            );
                          })()}
                        </div>
                      </div>
                    </div>
                    {/* Jos 2026-12-15: notas del arte (las de la solicitud y las de
                        correcciones anteriores) también se ven en la Corrección. */}
                    {(() => {
                      const pr = [prueba, ...(pruebasHermanas || [])].find(p => p.id === arte.pruebaColorId);
                      const notasArte = (pr?.notas || '').trim();
                      if (!notasArte) return null;
                      return (
                        <div>
                          <div className={`text-[10px] uppercase tracking-wide font-semibold mb-0.5 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>Notas del arte</div>
                          <div className={`text-[11px] whitespace-pre-wrap ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>{notasArte}</div>
                        </div>
                      );
                    })()}
                    {arte.motivo && (
                      <div>
                        <div className={`text-[10px] uppercase tracking-wide font-semibold mb-0.5 ${isDark ? 'text-red-300' : 'text-red-700'}`}>Motivo del rechazo</div>
                        <div className={`text-sm whitespace-pre-wrap ${isDark ? 'text-zinc-100' : 'text-gray-800'}`}>{arte.motivo}</div>
                      </div>
                    )}
                    {renderReferenciaDiseno(arte.pruebaColorId)}
                    {(arte.archivoAdjunto || arte.enlaceAdjunto) && (
                      <div className="space-y-1">
                        <div className={`text-[10px] uppercase tracking-wide font-semibold ${isDark ? 'text-red-300' : 'text-red-700'}`}>Referencias</div>
                        <div className="flex items-center gap-2 flex-wrap">
                          {arte.archivoAdjunto && (
                            <a href={arte.archivoAdjunto} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border ${isDark ? 'text-fuchsia-200 border-fuchsia-500/40 bg-fuchsia-500/10 hover:bg-fuchsia-500/20' : 'text-fuchsia-800 border-fuchsia-300 bg-fuchsia-50 hover:bg-fuchsia-100'}`}>
                              <FileImage className="h-3 w-3" /> Ver archivo
                            </a>
                          )}
                          {arte.enlaceAdjunto && (
                            <a href={arte.enlaceAdjunto} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border ${isDark ? 'text-cyan-200 border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20' : 'text-cyan-800 border-cyan-300 bg-cyan-50 hover:bg-cyan-100'}`}>
                              <ExternalLink className="h-3 w-3" /> Abrir link
                            </a>
                          )}
                        </div>
                      </div>
                    )}
                    {/* Botón "Subir nueva versión" por arte: abre el form
                        inline específico de ese arte. */}
                    {arte.pruebaColorId && !reenvioForms.has(arte.pruebaColorId) && !tareaYaCerrada && (
                      <button
                        onClick={() => openReenvio(arte.pruebaColorId!, arte.nombreArte || '')}
                        className={`mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${isDark ? 'border-fuchsia-500/60 text-fuchsia-100 bg-fuchsia-500/20 hover:bg-fuchsia-500/30' : 'border-fuchsia-400 text-fuchsia-800 bg-fuchsia-50 hover:bg-fuchsia-100'}`}
                      >
                        <Upload className="h-3.5 w-3.5" /> Realizar corrección
                      </button>
                    )}
                    {/* Form inline de reenvío POR ARTE — nombre + archivo + link.
                        Sin botón de guardado individual: el envío lo hace el
                        botón global al final del bloque. */}
                    {arte.pruebaColorId && reenvioForms.has(arte.pruebaColorId) && (() => {
                      const pid = arte.pruebaColorId!;
                      const f = reenvioForms.get(pid)!;
                      return (
                        <div className={`mt-3 rounded-lg border p-3 space-y-3 ${isDark ? 'bg-zinc-900/70 border-fuchsia-500/40' : 'bg-fuchsia-50/60 border-fuchsia-300'}`}>
                          <div className={`text-xs font-semibold flex items-center justify-between gap-2 ${isDark ? 'text-fuchsia-200' : 'text-fuchsia-800'}`}>
                            <span className="flex items-center gap-1.5">
                              <Upload className="h-3.5 w-3.5" /> Subir nueva versión del arte
                            </span>
                            <button
                              type="button"
                              onClick={() => closeReenvio(pid)}
                              disabled={reenvioGuardando}
                              className={`text-[11px] font-medium ${isDark ? 'text-zinc-400 hover:text-zinc-200' : 'text-gray-500 hover:text-gray-700'}`}
                            >
                              Quitar
                            </button>
                          </div>
                          <div>
                            <label className={`block text-[11px] font-medium mb-1 ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>Nombre del arte</label>
                            <input
                              type="text"
                              value={f.nombre}
                              onChange={(e) => updateReenvio(pid, { nombre: e.target.value })}
                              placeholder={arte.nombreArte || 'Nombre'}
                              disabled={reenvioGuardando}
                              className={`w-full text-xs rounded border px-2 py-1.5 ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100' : 'bg-white border-gray-300 text-gray-900'}`}
                            />
                          </div>
                          <div>
                            <label className={`block text-[11px] font-medium mb-1 ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>Archivo nuevo (JPG/PNG/MP4, opcional)</label>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,video/mp4,.jpg,.jpeg,.png,.mp4"
                              disabled={f.subiendo || reenvioGuardando}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) subirReenvioArchivo(pid, file);
                              }}
                              className={`block text-xs ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}
                            />
                            {f.subiendo && (
                              <div className={`text-[11px] mt-1 flex items-center gap-1 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                                <Loader2 className="h-3 w-3 animate-spin" /> Subiendo…
                              </div>
                            )}
                            {f.archivoNombre && !f.subiendo && (
                              <div className={`text-[11px] mt-1 ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>
                                Archivo cargado: {f.archivoNombre}
                              </div>
                            )}
                          </div>
                          <div>
                            <label className={`block text-[11px] font-medium mb-1 ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>O pega un link (Drive, Dropbox, etc.)</label>
                            <input
                              type="url"
                              value={f.enlace}
                              onChange={(e) => updateReenvio(pid, { enlace: e.target.value })}
                              placeholder="https://..."
                              disabled={reenvioGuardando}
                              className={`w-full text-xs rounded border px-2 py-1.5 ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100' : 'bg-white border-gray-300 text-gray-900'}`}
                            />
                          </div>
                          <div>
                            <label className={`block text-[11px] font-medium mb-1 ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>Nota para Diseño (opcional)</label>
                            <textarea
                              rows={2}
                              value={f.nota}
                              onChange={(e) => updateReenvio(pid, { nota: e.target.value })}
                              placeholder="Ej. Ya actualicé los artes en el link del cliente, favor de revisar de nuevo"
                              disabled={reenvioGuardando}
                              className={`w-full text-xs rounded border px-2 py-1.5 resize-none ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100' : 'bg-white border-gray-300 text-gray-900'}`}
                            />
                          </div>
                          {f.error && (
                            <div className={`text-[11px] rounded px-2 py-1.5 ${isDark ? 'bg-red-500/15 text-red-200' : 'bg-red-50 text-red-700'}`}>
                              {f.error}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  </Fragment>
                  );
                })}
              </div>
              {/* Botón global al pie del bloque — un solo envío para los N
                  artes que el asesor abrió. Si es 1 arte queda como el flujo
                  original; si son N, los manda a todos en paralelo. */}
              {reenvioForms.size > 0 && (() => {
                const openCount = reenvioForms.size;
                const listos = Array.from(reenvioForms.values()).filter(f => f.archivoUrl || f.enlace.trim()).length;
                return (
                  <div className={`mt-2 rounded-lg p-2.5 flex flex-col gap-2 border ${isDark ? 'bg-zinc-900/50 border-fuchsia-500/40' : 'bg-white border-fuchsia-300'}`}>
                    {reenvioMasivoError && (
                      <div className={`text-[11px] rounded px-2 py-1.5 ${isDark ? 'bg-red-500/15 text-red-200' : 'bg-red-50 text-red-700'}`}>
                        {reenvioMasivoError}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className={`text-[11px] ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>
                        {listos} / {openCount} arte{openCount === 1 ? '' : 's'} con archivo o link nuevo. Los demás se reenvían con el arte actual.
                      </div>
                      <button
                        type="button"
                        onClick={confirmarReenvioMasivo}
                        disabled={reenvioGuardando}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors disabled:opacity-50 ${isDark ? 'bg-fuchsia-500/30 text-fuchsia-100 hover:bg-fuchsia-500/40' : 'bg-fuchsia-500 text-white hover:bg-fuchsia-600'}`}
                      >
                        {reenvioGuardando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                        Guardar y enviar {openCount > 1 ? `los ${openCount} artes` : 'a revisión'}
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Jos 2026-12-07: version multi-carpeta — aviso "ya atendida" +
              boton global de reenvio. Los artes y su form inline ya salen
              dentro de cada acordeon; aqui solo queda el disparador global
              para cerrar todos los reenvios abiertos a la vez. */}
          {carpetasInfo.length > 0 && avisoRechazo && avisoRechazo.artes.length > 0 && (
            <div className="space-y-2">
              {tareaYaCerrada && (
                <div className={`text-[11px] rounded-md px-2.5 py-2 ${isDark ? 'bg-zinc-900/70 text-zinc-200 border border-zinc-700' : 'bg-white text-gray-700 border border-gray-200'}`}>
                  Esta corrección ya fue atendida (<span className="font-semibold">{tarea.estatus}</span>). La nueva versión del arte ya se envió a Diseño; para ver el estado actual consulta la tarea de Revisión de artes nueva en el drawer de la prueba.
                </div>
              )}
              {reenvioForms.size > 0 && (() => {
                const openCount = reenvioForms.size;
                const listos = Array.from(reenvioForms.values()).filter(f => f.archivoUrl || f.enlace.trim()).length;
                return (
                  <div className={`rounded-lg p-2.5 flex flex-col gap-2 border ${isDark ? 'bg-zinc-900/50 border-fuchsia-500/40' : 'bg-white border-fuchsia-300'}`}>
                    {reenvioMasivoError && (
                      <div className={`text-[11px] rounded px-2 py-1.5 ${isDark ? 'bg-red-500/15 text-red-200' : 'bg-red-50 text-red-700'}`}>
                        {reenvioMasivoError}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className={`text-[11px] ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>
                        {listos} / {openCount} arte{openCount === 1 ? '' : 's'} con archivo o link nuevo. Los demás se reenvían con el arte actual.
                      </div>
                      <button
                        type="button"
                        onClick={confirmarReenvioMasivo}
                        disabled={reenvioGuardando}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors disabled:opacity-50 ${isDark ? 'bg-fuchsia-500/30 text-fuchsia-100 hover:bg-fuchsia-500/40' : 'bg-fuchsia-500 text-white hover:bg-fuchsia-600'}`}
                      >
                        {reenvioGuardando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                        Guardar y enviar {openCount > 1 ? `los ${openCount} artes` : 'a revisión'}
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Plaza / circuito — Jos 2026-10-12: mismo detalle que se ve en el
              header del acordeon del modal padre, para que el revisor sepa de
              un vistazo donde va la prueba.
              Jos 2026-12-04: en multi-carpeta este chip es redundante y
              confuso (duplica una de las carpetas de arriba y aparenta un
              "articulo sobrante"). Solo lo mostramos cuando NO hay carpetas
              o hay 1 sola.
              Jos 2026-12-07: tambien ocultarlo cuando es Impresion/Recepcion
              multi-arte — los articulos ya salen en la lista de arriba y el
              chip de 1 solo circuito queda inconsistente con los N artes. */}
          {carpetasInfo.length === 0 && !(avisoImpresion && avisoImpresion.artes.length > 1) && (
            <div className={`rounded-lg border px-3 py-2 flex items-center gap-2 flex-wrap ${isDark ? 'bg-fuchsia-500/5 border-fuchsia-500/30' : 'bg-fuchsia-50/60 border-fuchsia-200'}`}>
              <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${isDark ? 'bg-fuchsia-500/20 text-fuchsia-200' : 'bg-fuchsia-100 text-fuchsia-700'}`}>
                #{prueba.sc_id}
              </span>
              <span className={`text-xs font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>
                {cara?.articulo || 'Circuito'}
              </span>
              {cara && (
                <span className={`text-[11px] ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>
                  · {cara.formato || 'Sin formato'} · {cara.plaza || cara.ciudad || cara.estados || 'Sin plaza'}
                </span>
              )}
            </div>
          )}

          {/* Preview del arte asociado a la prueba. Click abre lightbox.
              Jos 2026-10-12: usamos tarea.archivo (el arte en el momento de
              esa tarea) y NO prueba.archivo, para que al abrir una tarea
              rechazada vieja se vea el arte original rechazado, no el que
              se subio despues en el reenvio.
              Jos 2026-11-27: en Correccion batch y Seguimiento batch (N>1
              artes) cada card ya muestra su propia miniatura y boton "Ver
              arte", asi que ocultar este preview global para no confundir. */}
          {(tarea.archivo || prueba.archivo)
            && !(avisoRechazo && avisoRechazo.artes.length > 1)
            && !(avisoSeguimiento && avisoSeguimiento.artes.length > 1)
            && !(avisoImpresion && avisoImpresion.artes.length > 1) && (
            <div>
              <div className={`flex items-center gap-1.5 text-[10px] uppercase tracking-wide font-semibold mb-1.5 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                <FileImage className="h-3 w-3" /> Arte revisado en esta tarea
              </div>
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                className={`relative w-full h-64 max-lg:landscape:h-32 rounded-lg overflow-hidden border transition-all group ${isDark ? 'border-zinc-700 bg-zinc-800 hover:border-fuchsia-500/60' : 'border-gray-300 bg-gray-50 hover:border-fuchsia-400'}`}
                title="Click para ver en grande"
              >
                <img
                  src={tarea.archivo || prueba.archivo}
                  alt={prueba.nombre_arte || `Prueba #${prueba.id}`}
                  className="w-full h-full object-contain"
                />
                <div className={`absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity ${isDark ? 'bg-black/40' : 'bg-black/30'}`}>
                  <span className="text-xs font-semibold text-white px-2.5 py-1 rounded bg-black/60 inline-flex items-center gap-1">
                    <Search className="h-3 w-3" /> Ver en grande
                  </span>
                </div>
              </button>
              {prueba.nombre_arte && (
                <div className={`text-[11px] mt-1 truncate ${isDark ? 'text-zinc-400' : 'text-gray-500'}`} title={prueba.nombre_arte}>
                  v{prueba.version} · {prueba.nombre_arte}
                </div>
              )}
            </div>
          )}

          {/* Enlace externo adjunto a la prueba (Drive, Dropbox, etc.) —
              Jos 2026-10-12: puede venir junto con archivo o en lugar de el.
              Jos 2026-12-15: en el modelo de carpetas el enlace ya sale por
              artículo (CLIENTE/INTERNO arriba) y la prueba "Enlace del
              cliente" lo repetía aquí abajo; solo se muestra para pruebas
              legacy sin carpeta. */}
          {prueba.enlace_externo && prueba.carpeta_id == null && (
            <div>
              <div className={`flex items-center gap-1.5 text-[10px] uppercase tracking-wide font-semibold mb-1 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                <ExternalLink className="h-3 w-3" /> Link externo del arte
              </div>
              <a
                href={prueba.enlace_externo}
                target="_blank"
                rel="noreferrer"
                className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded border transition-colors break-all ${isDark ? 'text-cyan-200 border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20' : 'text-cyan-800 border-cyan-300 bg-cyan-50 hover:bg-cyan-100'}`}
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate max-w-[380px]" title={prueba.enlace_externo}>{prueba.enlace_externo}</span>
              </a>
            </div>
          )}

          {/* Resolucion previa — solo si la tarea ya fue atendida.
              Muestra motivo capturado, quien y cuando. */}
          {yaResuelta && resolucion && (
            <div className={`rounded-lg border px-3 py-2.5 ${esRechazada ? (isDark ? 'bg-red-500/10 border-red-500/40' : 'bg-red-50 border-red-200') : esAtendidaOk ? (isDark ? 'bg-emerald-500/10 border-emerald-500/40' : 'bg-emerald-50 border-emerald-200') : (isDark ? 'bg-zinc-800/60 border-zinc-700' : 'bg-gray-50 border-gray-200')}`}>
              <div className={`flex items-center gap-1.5 text-[10px] uppercase tracking-wide font-semibold mb-1.5 ${esRechazada ? (isDark ? 'text-red-200' : 'text-red-800') : esAtendidaOk ? (isDark ? 'text-emerald-200' : 'text-emerald-800') : (isDark ? 'text-zinc-300' : 'text-gray-600')}`}>
                {esRechazada ? <XCircle className="h-3 w-3" /> : esAtendidaOk ? <CheckCircle2 className="h-3 w-3" /> : <Flag className="h-3 w-3" />}
                {esRechazada ? 'Motivo del rechazo' : esAtendidaOk ? 'Resolución' : 'Detalle'}
              </div>
              {resolucion.motivo && (
                <div className={`text-sm whitespace-pre-wrap ${isDark ? 'text-zinc-100' : 'text-gray-800'}`}>
                  {resolucion.motivo}
                </div>
              )}
              {(resolucion.archivoAdjunto || resolucion.enlaceAdjunto) && (
                <div className="flex items-center gap-2 flex-wrap pt-1.5">
                  {resolucion.archivoAdjunto && (
                    <a href={resolucion.archivoAdjunto} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border ${isDark ? 'text-fuchsia-200 border-fuchsia-500/40 bg-fuchsia-500/10 hover:bg-fuchsia-500/20' : 'text-fuchsia-800 border-fuchsia-300 bg-fuchsia-50 hover:bg-fuchsia-100'}`}>
                      <FileImage className="h-3 w-3" /> Ver archivo adjunto
                    </a>
                  )}
                  {resolucion.enlaceAdjunto && (
                    <a href={resolucion.enlaceAdjunto} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border ${isDark ? 'text-cyan-200 border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20' : 'text-cyan-800 border-cyan-300 bg-cyan-50 hover:bg-cyan-100'}`}>
                      <ExternalLink className="h-3 w-3" /> Abrir link adjunto
                    </a>
                  )}
                </div>
              )}
              <div className={`text-[11px] mt-1.5 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                {resolucion.resueltaPor && <>Atendida por <span className={isDark ? 'text-zinc-200' : 'text-gray-700'}>{resolucion.resueltaPor}</span></>}
                {resolucion.resueltaAt && <> · {new Date(resolucion.resueltaAt).toLocaleString('es-MX')}</>}
              </div>
            </div>
          )}
          {/* Jos 2026-12-07: "Esta tarea ya fue atendida" solo cuando la
              tarea realmente esta terminal (Atendido/Finalizada/Rechazado).
              En Impresion/Recepcion el flujo nace Activo y yaResuelta queda
              true tambien en Activo (para pintar "Crear recepcion" en el
              footer), pero Activo no es "ya atendida" — eso confundia al
              usuario. */}
          {yaResuelta && !resolucion && tareaYaCerrada && (
            <div className={`rounded-lg border px-3 py-2.5 text-xs ${isDark ? 'bg-zinc-800/60 border-zinc-700 text-zinc-400' : 'bg-gray-50 border-gray-200 text-gray-500'}`}>
              Esta tarea ya fue atendida.
            </div>
          )}

          {/* Aviso: la tarea rechazada ya se reenvio y no se puede volver a editar.
              Jos 2026-10-12.
              Caso A: la prueba paso a otro estatus (ej. 'revision_artes') tras reenvio.
              Caso B: la prueba volvio a 'rechazada' pero esta tarea es un rechazo
              viejo, no el actual (existe una tarea de Revision mas reciente). */}
          {esRechazada && esRevision && !esUltimaRevision && (
            <div className={`rounded-lg border px-3 py-2.5 text-xs flex items-start gap-2 ${isDark ? 'bg-amber-500/10 border-amber-500/40 text-amber-100' : 'bg-amber-50 border-amber-300 text-amber-800'}`}>
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                Este rechazo ya fue atendido en un reenvío posterior. No se puede volver a editar — se conserva como registro histórico.
              </div>
            </div>
          )}
          {esRechazada && esRevision && esUltimaRevision && prueba.estatus !== 'rechazada' && (
            <div className={`rounded-lg border px-3 py-2.5 text-xs flex items-start gap-2 ${isDark ? 'bg-amber-500/10 border-amber-500/40 text-amber-100' : 'bg-amber-50 border-amber-300 text-amber-800'}`}>
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                Esta prueba ya fue reenviada después del rechazo (actualmente está en <b>{ESTATUS_LABEL[prueba.estatus]}</b>). No se puede volver a editar este rechazo.
              </div>
            </div>
          )}

          {/* Formulario inline para reenviar la prueba rechazada — Jos 2026-10-12.
              Sobreescribe la MISMA prueba, no crea una v2 nueva. */}
          {showReenviarForm && puedeReenviar && (
            <div className={`rounded-lg border p-3 space-y-3 ${isDark ? 'bg-fuchsia-500/5 border-fuchsia-500/30' : 'bg-fuchsia-50/50 border-fuchsia-300'}`}>
              <div className={`text-[10px] uppercase tracking-wide font-semibold flex items-center gap-1.5 ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-700'}`}>
                <Upload className="h-3 w-3" /> Reenviar a revisión
              </div>
              <div className={`text-[11px] ${isDark ? 'text-zinc-300' : 'text-gray-600'}`}>
                Sube el arte corregido. Se enviará la MISMA prueba a los mismos revisores (sin crear versión nueva).
              </div>

              <div>
                <label className={`text-[11px] font-semibold ${isDark ? 'text-zinc-200' : 'text-gray-800'}`}>Arte *</label>
                {reenviarFile && reenviarUrl ? (
                  <div className={`mt-1 flex items-center gap-2 text-xs rounded border px-2 py-1.5 ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-200' : 'bg-white border-gray-300 text-gray-700'}`}>
                    <FileImage className="h-3.5 w-3.5" />
                    <span className="truncate flex-1">{reenviarFile.name}</span>
                    <button
                      type="button"
                      onClick={() => { setReenviarFile(null); setReenviarUrl(null); }}
                      className={`text-[10px] font-medium ${isDark ? 'text-fuchsia-300 hover:text-fuchsia-200' : 'text-fuchsia-700 hover:text-fuchsia-900'}`}
                    >
                      Cambiar
                    </button>
                  </div>
                ) : (
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUploadReenviar(f); }}
                    disabled={reenviarUploading}
                    className={`mt-1 w-full text-[11px] file:mr-2 file:py-1 file:px-2 file:rounded file:border file:text-[11px] file:font-medium ${isDark ? 'text-zinc-300 file:bg-zinc-800 file:border-zinc-700 file:text-zinc-200' : 'text-gray-700 file:bg-white file:border-gray-300 file:text-gray-700'}`}
                  />
                )}
                {reenviarUploading && (
                  <div className={`mt-1 flex items-center gap-1.5 text-[10px] ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                    <Loader2 className="h-3 w-3 animate-spin" /> Subiendo arte...
                  </div>
                )}
                {/* Jos 2026-10-12: enlace independiente al archivo, pueden coexistir */}
                <div className={`text-[10px] uppercase tracking-wide font-semibold mt-2 mb-1 ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>
                  Y / o pega un link (Drive, Dropbox, etc.)
                </div>
                <input
                  type="url"
                  value={reenviarEnlace}
                  onChange={(e) => setReenviarEnlace(e.target.value)}
                  placeholder="https://drive.google.com/..."
                  className={`w-full text-xs rounded-md border px-2.5 py-1.5 outline-none ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 focus:border-fuchsia-500/60' : 'bg-white border-gray-300 text-gray-900 focus:border-fuchsia-400'}`}
                />
                {reenviarEnlace.trim() && !esUrlValido(reenviarEnlace) && (
                  <div className={`text-[11px] mt-1 flex items-center gap-1 ${isDark ? 'text-red-300' : 'text-red-600'}`}>
                    <AlertCircle className="h-3 w-3" /> Debe comenzar con http:// o https://
                  </div>
                )}
              </div>

              <div>
                <label className={`text-[11px] font-semibold ${isDark ? 'text-zinc-200' : 'text-gray-800'}`}>Nombre del arte</label>
                <input
                  type="text"
                  value={reenviarNombre}
                  onChange={(e) => setReenviarNombre(e.target.value)}
                  placeholder="Ej. prueba 5 corregida"
                  className={`mt-1 w-full text-xs rounded-md border px-2.5 py-1.5 outline-none ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 focus:border-fuchsia-500/60' : 'bg-white border-gray-300 text-gray-900 focus:border-fuchsia-400'}`}
                />
              </div>

              <div>
                <label className={`text-[11px] font-semibold ${isDark ? 'text-zinc-200' : 'text-gray-800'}`}>Notas (opcional)</label>
                <textarea
                  value={reenviarNotas}
                  onChange={(e) => setReenviarNotas(e.target.value)}
                  rows={2}
                  placeholder="Cambios aplicados..."
                  className={`mt-1 w-full text-xs rounded-md border px-2.5 py-1.5 outline-none ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 focus:border-fuchsia-500/60' : 'bg-white border-gray-300 text-gray-900 focus:border-fuchsia-400'}`}
                />
              </div>

              {reenviarError && (
                <div className={`text-[11px] px-2 py-1 rounded ${isDark ? 'bg-red-500/15 text-red-200 border border-red-500/30' : 'bg-red-50 text-red-700 border border-red-200'}`}>
                  {reenviarError}
                </div>
              )}
            </div>
          )}

          {asignados.length > 0 && (
            <div>
              <div className={`flex items-center gap-1.5 text-[10px] uppercase tracking-wide font-semibold mb-1 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                <Users className="h-3 w-3" /> Asignados ({asignados.length})
              </div>
              <div className={`text-xs ${isDark ? 'text-zinc-200' : 'text-gray-700'}`}>{asignados.join(', ')}</div>
            </div>
          )}

          {/* Jos 2026-10-29: cuando es Seguimiento de RA, mostrar el motivo
              de aprobacion y los adjuntos capturados por el diseñador en el
              modal de aprobacion. Se leen del contenido JSON de la tarea
              (motivoAprobacion / aprobacionArchivo / aprobacionEnlace). */}
          {esSeguimiento && (() => {
            if (!tarea.contenido) return null;
            let data: any = null;
            try { data = JSON.parse(tarea.contenido); } catch { return null; }
            const motivo = data?.motivoAprobacion;
            const archivo = data?.aprobacionArchivo;
            const enlace = data?.aprobacionEnlace;
            if (!motivo && !archivo && !enlace) return null;
            return (
              <div className={`text-xs rounded-md border px-3 py-2 space-y-2 ${isDark ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide font-semibold">
                  <CheckCircle2 className="h-3 w-3" /> Motivo de aprobación
                </div>
                {motivo && <div className="whitespace-pre-wrap">{motivo}</div>}
                {(archivo || enlace) && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {archivo && (
                      <a href={archivo} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded border ${isDark ? 'border-emerald-500/40 hover:bg-emerald-500/20' : 'border-emerald-300 hover:bg-emerald-100'}`}>
                        <FileImage className="h-3 w-3" /> Archivo
                      </a>
                    )}
                    {enlace && (
                      <a href={enlace} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded border ${isDark ? 'border-emerald-500/40 hover:bg-emerald-500/20' : 'border-emerald-300 hover:bg-emerald-100'}`}>
                        <ExternalLink className="h-3 w-3" /> Link
                      </a>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Jos 2026-11-12: número de impresiones visible en Impresión Y
              Recepción (al crear la Recepción se arrastra el número de la
              Impresión para que Operaciones vea cuántas debe recibir).
              Jos 2026-12-07: ocultar el total cuando hay avisoImpresion
              multi-arte — ahi cada arte ya muestra su propio # de
              impresiones y el total global es redundante. */}
          {(esImpresion || esRecepcion) && tarea.num_impresiones != null && !avisoImpresion && (
            <div className={`rounded-md px-3 py-2 border flex items-center gap-2 ${isDark ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-100' : 'bg-indigo-50 border-indigo-200 text-indigo-900'}`}>
              <Printer className={`h-4 w-4 ${isDark ? 'text-indigo-300' : 'text-indigo-700'}`} />
              <div className="flex-1">
                <div className={`text-[10px] font-semibold uppercase tracking-wide ${isDark ? 'text-indigo-200' : 'text-indigo-700'}`}>
                  {esRecepcion ? 'Impresiones a recibir' : 'Impresiones solicitadas'}
                </div>
                <div className="text-sm font-semibold">{tarea.num_impresiones}</div>
              </div>
            </div>
          )}
          {esRecepcion && numImpresionesRecibidas != null && (
            <div className={`rounded-md px-3 py-2 border flex items-center gap-2 ${isDark ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100' : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
              <CheckCircle2 className={`h-4 w-4 ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`} />
              <div className="flex-1">
                <div className={`text-[10px] font-semibold uppercase tracking-wide ${isDark ? 'text-emerald-200' : 'text-emerald-700'}`}>
                  Impresiones recibidas
                </div>
                <div className="text-sm font-semibold">{numImpresionesRecibidas}</div>
              </div>
            </div>
          )}

          {/* Jos 2026-11-12: en la tarea Recepción mostramos los datos que
              se capturaron al crearla (fecha estimada + PDF guía) para que
              Operaciones pueda revisar antes de registrar la recepción. */}
          {esRecepcion && (recepcionFechaEstimada || recepcionGuiaPdfUrl) && (
            <div className={`rounded-md px-3 py-2 border ${isDark ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-100' : 'bg-indigo-50 border-indigo-200 text-indigo-900'} space-y-1.5`}>
              <div className={`text-[10px] font-semibold uppercase tracking-wide ${isDark ? 'text-indigo-200' : 'text-indigo-700'}`}>
                Datos de la recepción
              </div>
              {recepcionFechaEstimada && (
                <div className="flex items-center gap-1.5 text-xs">
                  <span className={`${isDark ? 'text-indigo-300' : 'text-indigo-700'}`}>Fecha estimada:</span>
                  <span className="font-medium">{new Date(recepcionFechaEstimada).toLocaleDateString('es-MX', { day: '2-digit', month: 'long', year: 'numeric' })}</span>
                </div>
              )}
              {recepcionGuiaPdfUrl && (
                <a
                  href={recepcionGuiaPdfUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2 py-1 rounded border ${isDark ? 'border-indigo-400/50 text-indigo-100 bg-indigo-500/15 hover:bg-indigo-500/25' : 'border-indigo-300 text-indigo-800 bg-white hover:bg-indigo-100'}`}
                >
                  <FileImage className="h-3 w-3" /> Ver guía del proveedor (PDF)
                </a>
              )}
            </div>
          )}

          {!yaResuelta && !esRecepcion && (
            <div className={`text-xs rounded-md px-3 py-2 ${isDark ? 'bg-zinc-800/60 text-zinc-300 border border-zinc-700' : 'bg-gray-50 text-gray-600 border border-gray-200'}`}>
              {esRevision
                ? 'Aprobar permite al arte avanzar a producción. Rechazar devuelve la prueba al diseñador con un comentario.'
                : esSeguimiento
                  ? 'Marca la tarea de seguimiento como finalizada una vez atendida la aprobación del cliente.'
                  : 'Elige una acción para resolver esta tarea.'}
            </div>
          )}

          {/* Formulario de rechazo (solo cuando el usuario pulsa Rechazar) */}
          {showRechazoInput && (
            <div ref={rechazoFormRef} className="space-y-1.5">
              <label className={`text-[11px] font-semibold ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>
                Motivo del rechazo *
              </label>
              <textarea
                value={comentarioRechazo}
                onChange={(e) => setComentarioRechazo(e.target.value)}
                rows={3}
                autoFocus
                placeholder="Describe por qué se rechaza la prueba..."
                className={`w-full text-xs rounded-md border px-2.5 py-1.5 outline-none transition-colors ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 placeholder-zinc-500 focus:border-fuchsia-500/60' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400 focus:border-fuchsia-400'}`}
              />

              {/* Jos 2026-10-12: adjuntos opcionales del rechazo. Pueden ir
                  archivo, link, ambos o ninguno. Se mandan al back y llegan
                  a la notificacion del creador. */}
              <div className="pt-2 space-y-2">
                <div className={`text-[11px] font-semibold ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>
                  Reemplazar arte (JPG, PNG o MP4, opcional)
                </div>
                {rechazoFile && rechazoFileUrl ? (
                  <div className={`flex items-center gap-2 text-xs rounded border px-2 py-1.5 ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-200' : 'bg-white border-gray-300 text-gray-700'}`}>
                    <FileImage className="h-3.5 w-3.5" />
                    <span className="truncate flex-1">{rechazoFile.name}</span>
                    <button
                      type="button"
                      onClick={() => { setRechazoFile(null); setRechazoFileUrl(null); }}
                      className={`text-[10px] font-medium ${isDark ? 'text-fuchsia-300 hover:text-fuchsia-200' : 'text-fuchsia-700 hover:text-fuchsia-900'}`}
                    >
                      Quitar
                    </button>
                  </div>
                ) : (
                  <input
                    type="file"
                    accept="image/jpeg,image/png,video/mp4,.jpg,.jpeg,.png,.mp4"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUploadRechazo(f); }}
                    disabled={rechazoFileUploading}
                    className={`w-full text-[11px] file:mr-2 file:py-1 file:px-2 file:rounded file:border file:text-[11px] file:font-medium ${isDark ? 'text-zinc-300 file:bg-zinc-800 file:border-zinc-700 file:text-zinc-200' : 'text-gray-700 file:bg-white file:border-gray-300 file:text-gray-700'}`}
                  />
                )}
                {rechazoFileUploading && (
                  <div className={`flex items-center gap-1.5 text-[10px] ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                    <Loader2 className="h-3 w-3 animate-spin" /> Subiendo archivo...
                  </div>
                )}
                <input
                  type="url"
                  value={rechazoEnlace}
                  onChange={(e) => setRechazoEnlace(e.target.value)}
                  placeholder="O pega un link (Drive, Dropbox, etc.)"
                  className={`w-full text-xs rounded-md border px-2.5 py-1.5 outline-none ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 focus:border-fuchsia-500/60' : 'bg-white border-gray-300 text-gray-900 focus:border-fuchsia-400'}`}
                />
                {rechazoEnlace.trim() && !esUrlValido(rechazoEnlace) && (
                  <div className={`text-[11px] flex items-center gap-1 ${isDark ? 'text-red-300' : 'text-red-600'}`}>
                    <AlertCircle className="h-3 w-3" /> Debe comenzar con http:// o https://
                  </div>
                )}
                {renderCampoReferenciaRev('rechazo')}
              </div>
            </div>
          )}

          {/* Jos 2026-10-29: formulario de aprobacion para RA (mismo patron
              que el rechazo pero en verde). En PC no se usa — ahi aprobar
              sigue siendo click directo sin modal. */}
          {showAprobacionInput && (
            <div className="space-y-1.5">
              <label className={`text-[11px] font-semibold ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>
                Motivo de aprobación *
              </label>
              <textarea
                value={comentarioAprobacion}
                onChange={(e) => setComentarioAprobacion(e.target.value)}
                rows={3}
                autoFocus
                placeholder="Describe la aprobación de la revisión anticipada..."
                className={`w-full text-xs rounded-md border px-2.5 py-1.5 outline-none transition-colors ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 placeholder-zinc-500 focus:border-emerald-500/60' : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400 focus:border-emerald-400'}`}
              />
              <div className="pt-2 space-y-2">
                <div className={`text-[11px] font-semibold ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>
                  Reemplazar arte (JPG, PNG o MP4, opcional)
                </div>
                {aprobacionFile && aprobacionFileUrl ? (
                  <div className={`flex items-center gap-2 text-xs rounded border px-2 py-1.5 ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-200' : 'bg-white border-gray-300 text-gray-700'}`}>
                    <FileImage className="h-3.5 w-3.5" />
                    <span className="truncate flex-1">{aprobacionFile.name}</span>
                    <button
                      type="button"
                      onClick={() => { setAprobacionFile(null); setAprobacionFileUrl(null); }}
                      className={`text-[10px] font-medium ${isDark ? 'text-emerald-300 hover:text-emerald-200' : 'text-emerald-700 hover:text-emerald-900'}`}
                    >
                      Quitar
                    </button>
                  </div>
                ) : (
                  <input
                    type="file"
                    accept="image/jpeg,image/png,video/mp4,.jpg,.jpeg,.png,.mp4"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUploadAprobacion(f); }}
                    disabled={aprobacionFileUploading}
                    className={`w-full text-[11px] file:mr-2 file:py-1 file:px-2 file:rounded file:border file:text-[11px] file:font-medium ${isDark ? 'text-zinc-300 file:bg-zinc-800 file:border-zinc-700 file:text-zinc-200' : 'text-gray-700 file:bg-white file:border-gray-300 file:text-gray-700'}`}
                  />
                )}
                {aprobacionFileUploading && (
                  <div className={`flex items-center gap-1.5 text-[10px] ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                    <Loader2 className="h-3 w-3 animate-spin" /> Subiendo archivo...
                  </div>
                )}
                <input
                  type="url"
                  value={aprobacionEnlace}
                  onChange={(e) => setAprobacionEnlace(e.target.value)}
                  placeholder="O pega un link (Drive, Dropbox, etc.)"
                  className={`w-full text-xs rounded-md border px-2.5 py-1.5 outline-none ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 focus:border-emerald-500/60' : 'bg-white border-gray-300 text-gray-900 focus:border-emerald-400'}`}
                />
                {aprobacionEnlace.trim() && !esUrlValido(aprobacionEnlace) && (
                  <div className={`text-[11px] flex items-center gap-1 ${isDark ? 'text-red-300' : 'text-red-600'}`}>
                    <AlertCircle className="h-3 w-3" /> Debe comenzar con http:// o https://
                  </div>
                )}
                {renderCampoReferenciaRev('aprobacion')}
              </div>
            </div>
          )}
          {/* Jos 2026-12-29 (Asana 1216760439486661): la bitácora compartida
              también dentro de la tarea real (revisión, corrección, seguimiento). */}
          <div className="pt-3">
            <BitacoraTareaArtes tareaId={tarea.id} isDark={isDark} defaultOpen={false} />
          </div>
        </div>

        {/* Footer con acciones */}
        <div className={`shrink-0 px-5 py-3 max-lg:landscape:py-2 max-lg:landscape:px-3 flex flex-wrap items-center justify-end gap-2 border-t ${isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-gray-200 bg-gray-50/60'}`}>
          {yaResuelta ? (
            // Tarea ya atendida: Cerrar + "Subir arte / Reenviar" si fue rechazada.
            // Jos 2026-10-12: el creador puede editar la MISMA prueba inline en
            // este mismo modal (no se crea v2).
            <>
              {showReenviarForm ? (
                <>
                  <button
                    onClick={() => { setShowReenviarForm(false); setReenviarError(null); }}
                    disabled={reenviarMutation.isPending}
                    className={`text-xs font-medium px-3 py-1.5 rounded border transition-colors ${isDark ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-gray-300 text-gray-700 hover:bg-gray-100'} disabled:opacity-50`}
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={() => reenviarMutation.mutate()}
                    disabled={reenviarMutation.isPending || reenviarUploading || (!reenviarUrl && !reenviarEnlace.trim())}
                    className={`text-xs font-semibold px-4 py-2 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-fuchsia-500/60 text-fuchsia-100 bg-fuchsia-500/20 hover:bg-fuchsia-500/30' : 'border-fuchsia-400 text-fuchsia-800 bg-fuchsia-50 hover:bg-fuchsia-100'} disabled:opacity-50`}
                  >
                    {reenviarMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    Reenviar a revisión
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={onClose}
                    className={`text-xs font-semibold px-4 py-2 rounded border transition-colors ${isDark ? 'border-zinc-700 text-zinc-200 bg-zinc-800 hover:bg-zinc-700' : 'border-gray-300 text-gray-800 bg-white hover:bg-gray-50'}`}
                  >
                    Cerrar
                  </button>
                  {/* Jos 2026-11-12: Descargar arte visible en el detalle de
                      la tarea Impresión (activa/finalizada) para reenviarlo
                      al proveedor en cualquier momento.
                      Jos 2026-12-07: ocultar en multi-arte — cada arte ya
                      trae su propio boton Descargar arte arriba. */}
                  {esImpresion && (prueba.archivo || prueba.enlace_externo)
                    && !(avisoImpresion && avisoImpresion.artes.length > 1) && (
                    <a
                      href={prueba.archivo || prueba.enlace_externo || '#'}
                      target="_blank"
                      rel="noreferrer"
                      download={prueba.archivo ? (prueba.nombre_arte || `arte-prueba-${prueba.id}`) : undefined}
                      className={`text-xs font-semibold px-4 py-2 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-emerald-500/60 text-emerald-100 bg-emerald-500/20 hover:bg-emerald-500/30' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'}`}
                    >
                      <Download className="h-3.5 w-3.5" /> Descargar arte
                    </a>
                  )}
                  {/* Jos 2026-11-12: Crear tarea Recepción desde aquí (como
                      en Gestor de Artes). PDF guía opcional, asignado hereda
                      de la tarea Impresión. Se oculta si ya existe Recepción. */}
                  {/* Jos 2026-11-27: la campaña puede venir de la tarea
                      (heredada al crearse) aunque la prueba_color.campania_id
                      aún esté null porque nació en propuesta. Preferimos la
                      de la tarea. Si ni la tarea ni la prueba la tienen,
                      permitimos crear igual (con el guard en el submodal). */}
                  {esImpresion && !yaTieneRecepcion && (
                    <button
                      onClick={() => setShowRecepcion(true)}
                      disabled={isSaving}
                      className={`text-xs font-semibold px-4 py-2 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-indigo-500/60 text-indigo-100 bg-indigo-500/20 hover:bg-indigo-500/30' : 'border-indigo-400 text-indigo-800 bg-indigo-50 hover:bg-indigo-100'} disabled:opacity-50`}
                    >
                      <ClipboardList className="h-3.5 w-3.5" /> Crear recepción
                    </button>
                  )}
                  {puedeReenviar && (
                    <button
                      onClick={() => setShowReenviarForm(true)}
                      className={`text-xs font-semibold px-4 py-2 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-fuchsia-500/60 text-fuchsia-100 bg-fuchsia-500/20 hover:bg-fuchsia-500/30' : 'border-fuchsia-400 text-fuchsia-800 bg-fuchsia-50 hover:bg-fuchsia-100'}`}
                    >
                      <Upload className="h-3.5 w-3.5" /> Subir arte corregido
                    </button>
                  )}
                </>
              )}
            </>
          ) : showRechazoInput ? (
            <>
              <button
                onClick={() => { setShowRechazoInput(false); setComentarioRechazo(''); }}
                disabled={isSaving}
                className={`text-xs font-medium px-3 py-1.5 rounded border transition-colors ${isDark ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-gray-300 text-gray-700 hover:bg-gray-100'} disabled:opacity-50`}
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  const motivoLimpio = comentarioRechazo.trim();
                  if (!motivoLimpio) {
                    alert('El motivo del rechazo es obligatorio');
                    return;
                  }
                  const enlaceLimpio = rechazoEnlace.trim();
                  if (enlaceLimpio && !esUrlValido(enlaceLimpio)) {
                    alert('El link no es válido. Debe comenzar con http:// o https://');
                    return;
                  }
                  onRechazar(motivoLimpio, {
                    archivo_adjunto: rechazoFileUrl || null,
                    enlace_adjunto: enlaceLimpio || null,
                    referencia_adjunto: refRevFileUrl || null,
                  });
                }}
                disabled={isSaving || rechazoFileUploading || refRevUploading || !comentarioRechazo.trim()}
                className={`text-xs font-semibold px-3 py-1.5 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-red-500/60 text-red-100 bg-red-500/20 hover:bg-red-500/30' : 'border-red-400 text-red-800 bg-red-50 hover:bg-red-100'} disabled:opacity-50`}
              >
                {isSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : <XCircle className="h-3 w-3" />}
                Confirmar rechazo
              </button>
            </>
          ) : showAprobacionInput ? (
            <>
              <button
                onClick={() => { setShowAprobacionInput(false); setComentarioAprobacion(''); }}
                disabled={isSaving}
                className={`text-xs font-medium px-3 py-1.5 rounded border transition-colors ${isDark ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-gray-300 text-gray-700 hover:bg-gray-100'} disabled:opacity-50`}
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  const motivoLimpio = comentarioAprobacion.trim();
                  if (!motivoLimpio) {
                    alert('El motivo de aprobación es obligatorio');
                    return;
                  }
                  const enlaceLimpio = aprobacionEnlace.trim();
                  if (enlaceLimpio && !esUrlValido(enlaceLimpio)) {
                    alert('El link no es válido. Debe comenzar con http:// o https://');
                    return;
                  }
                  onAprobar({
                    comentario: motivoLimpio,
                    archivo_adjunto: aprobacionFileUrl || null,
                    enlace_adjunto: enlaceLimpio || null,
                    referencia_adjunto: refRevFileUrl || null,
                  });
                }}
                disabled={isSaving || aprobacionFileUploading || refRevUploading || !comentarioAprobacion.trim()}
                className={`text-xs font-semibold px-3 py-1.5 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-emerald-500/60 text-emerald-100 bg-emerald-500/20 hover:bg-emerald-500/30' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'} disabled:opacity-50`}
              >
                {isSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
                Confirmar aprobación
              </button>
            </>
          ) : (
            <>
              <button
                onClick={onClose}
                disabled={isSaving}
                className={`text-xs font-medium px-3 py-1.5 rounded border transition-colors ${isDark ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-gray-300 text-gray-700 hover:bg-gray-100'} disabled:opacity-50`}
              >
                Cerrar
              </button>
              {esRevision && puedeRevisar && (
                <>
                  <button
                    onClick={() => setShowRechazoInput(true)}
                    disabled={isSaving}
                    className={`text-xs font-semibold px-3 py-1.5 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-red-500/50 text-red-200 bg-red-500/10 hover:bg-red-500/20' : 'border-red-400 text-red-800 bg-red-50 hover:bg-red-100'} disabled:opacity-50`}
                  >
                    <XCircle className="h-3 w-3" /> Rechazar
                  </button>
                  <button
                    onClick={() => setShowAprobacionInput(true)}
                    disabled={isSaving}
                    className={`text-xs font-semibold px-3 py-1.5 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-emerald-500/60 text-emerald-100 bg-emerald-500/20 hover:bg-emerald-500/30' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'} disabled:opacity-50`}
                  >
                    {isSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
                    Aprobar
                  </button>
                </>
              )}
              {esSeguimiento && puedeCrear && !yaResuelta && (
                <>
                  {/* Jos 2026-12-07: el botón "Pedido de impresión" se movió
                      FUERA de este modal, a la vista de la Solicitud. Para
                      que los checkboxes alla puedan activarse la Seguimiento
                      debe quedar en Atendido — por eso aqui vive el boton
                      "Finalizar" tambien para el flujo Prueba de Color (antes
                      solo RA lo tenia). El asesor confirma con el cliente,
                      finaliza desde aqui, y despues selecciona artes afuera. */}
                  <button
                    onClick={onFinalizar}
                    disabled={isSaving}
                    className={`text-xs font-semibold px-3 py-1.5 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-emerald-500/60 text-emerald-100 bg-emerald-500/20 hover:bg-emerald-500/30' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'} disabled:opacity-50`}
                  >
                    {isSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
                    Finalizar
                  </button>
                </>
              )}
              {/* Jos 2026-11-12: botón único para la tarea Recepción =
                  "Marcar como recibida" (finaliza la tarea). Reemplaza al
                  genérico Aprobar/Finalizar porque Operaciones solo necesita
                  confirmar que llegó la impresión. */}
              {esRecepcion && !yaResuelta && (
                <button
                  onClick={() => setShowConfirmarRecibidas(true)}
                  disabled={isSaving || recibiendoRecepcion}
                  className={`text-xs font-semibold px-3 py-1.5 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-emerald-500/60 text-emerald-100 bg-emerald-500/20 hover:bg-emerald-500/30' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'} disabled:opacity-50`}
                >
                  {recibiendoRecepcion ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
                  Marcar como recibida
                </button>
              )}
              {/* Jos 2026-11-12: en el detalle de la tarea Impresión mostramos
                  botón para descargar el arte (que el usuario ya vio en el
                  submodal de crear pedido, pero también lo quiere acá para
                  reenviárselo al proveedor en cualquier momento).
                  Jos 2026-12-07: en multi-arte cada arte ya tiene su propio
                  boton "Descargar arte" arriba, asi que este del footer es
                  redundante y confunde (parece que descarga "el arte" cuando
                  en realidad es solo el representante). */}
              {esImpresion && (prueba.archivo || prueba.enlace_externo)
                && !(avisoImpresion && avisoImpresion.artes.length > 1) && (
                <a
                  href={prueba.archivo || prueba.enlace_externo || '#'}
                  target="_blank"
                  rel="noreferrer"
                  download={prueba.archivo ? (prueba.nombre_arte || `arte-prueba-${prueba.id}`) : undefined}
                  className={`text-xs font-semibold px-3 py-1.5 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-emerald-500/60 text-emerald-100 bg-emerald-500/20 hover:bg-emerald-500/30' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'}`}
                >
                  <Download className="h-3 w-3" /> Descargar arte
                </a>
              )}
            </>
          )}
        </div>
      </div>

      {/* Lightbox del arte — overlay por encima de todo (z-[90]) */}
      {lightboxArteBatch && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/90"
          onClick={(e) => { e.stopPropagation(); setLightboxArteBatch(null); }}
        >
          <button
            onClick={(e) => { e.stopPropagation(); setLightboxArteBatch(null); }}
            className="absolute top-4 right-4 p-2 rounded-full bg-black/60 text-white hover:bg-black/80 transition-colors z-10"
            title="Cerrar"
          >
            <X className="h-5 w-5" />
          </button>
          <a
            href={lightboxArteBatch.url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="absolute top-4 left-4 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/60 text-white text-xs font-medium hover:bg-black/80 transition-colors z-10"
            title="Abrir original en pestaña nueva"
          >
            <FileImage className="h-3.5 w-3.5" /> Abrir original
          </a>
          <img
            src={lightboxArteBatch.url}
            alt={lightboxArteBatch.label}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-full object-contain rounded shadow-2xl"
          />
          {lightboxArteBatch.label && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-4 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-black/60 text-white text-xs font-medium"
            >
              {lightboxArteBatch.label}
            </div>
          )}
        </div>
      )}
      {lightboxOpen && (tarea.archivo || prueba.archivo) && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/90"
          onClick={(e) => { e.stopPropagation(); setLightboxOpen(false); }}
        >
          <button
            onClick={(e) => { e.stopPropagation(); setLightboxOpen(false); }}
            className="absolute top-4 right-4 p-2 rounded-full bg-black/60 text-white hover:bg-black/80 transition-colors z-10"
            title="Cerrar"
          >
            <X className="h-5 w-5" />
          </button>
          <a
            href={tarea.archivo || prueba.archivo}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="absolute top-4 left-4 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/60 text-white text-xs font-medium hover:bg-black/80 transition-colors z-10"
            title="Abrir original en pestaña nueva"
          >
            <FileImage className="h-3.5 w-3.5" /> Abrir original
          </a>
          <img
            src={tarea.archivo || prueba.archivo}
            alt={prueba.nombre_arte || `Prueba #${prueba.id}`}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-full object-contain rounded shadow-2xl"
          />
          {prueba.nombre_arte && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-4 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-black/60 text-white text-xs font-medium"
            >
              v{prueba.version} · {prueba.nombre_arte}
            </div>
          )}
        </div>
      )}

      {/* Jos 2026-10-29: sub-modal pedido de impresion desde la tarea
          Seguimiento. Captura num_impresiones y crea tarea tipo 'Impresión'
          en la campania asociada via POST /campanas/:id/tareas. */}
      {showRecepcion && prueba.campania_id && (
        <RecepcionSubmodal
          tareaImpresion={tarea}
          prueba={prueba}
          cara={cara}
          isDark={isDark}
          onClose={() => setShowRecepcion(false)}
          onCreated={() => { setShowRecepcion(false); onClose(); }}
        />
      )}
      {showPedidoImpresion && prueba.campania_id && (
        <PedidoImpresionSubmodal
          prueba={prueba}
          // Jos 2026-11-27: en Seguimiento batch pasamos las pruebas aprobadas
          // (match por pruebaColorId del aviso) para que el submodal muestre
          // un input de # impresiones por cada arte y cree N tareas Impresión.
          pruebasBatch={(esSeguimiento && avisoSeguimiento && avisoSeguimiento.artes.length > 1 && pruebasHermanas)
            ? (avisoSeguimiento.artes
                .map(a => pruebasHermanas.find(p => p.id === a.pruebaColorId))
                .filter((p): p is PruebaColor => !!p))
            : undefined}
          cara={cara}
          tareaSeguimientoId={esSeguimiento ? tarea.id : null}
          // Jos 2026-12-01 (Fase 6): propagar carpeta a Impresion si viene.
          carpetaInfo={carpetaInfo ? { id: carpetaInfo.id, nombre: carpetaInfo.nombre, enlaceInterno: carpetaInfo.enlaceInterno } : null}
          // Jos 2026-12-07: en multi-carpeta pasamos todas las carpetas para
          // que el submodal agrupe los artes por articulo en acordeones.
          carpetasInfo={carpetasInfo.length > 1 ? carpetasInfo.map(c => ({ id: c.id, nombre: c.nombre, enlaceInterno: c.enlaceInterno })) : undefined}
          isDark={isDark}
          onClose={() => setShowPedidoImpresion(false)}
          onCreated={() => { setShowPedidoImpresion(false); onClose(); }}
        />
      )}
      {showConfirmarRecibidas && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60"
          onClick={() => !recibiendoRecepcion && setShowConfirmarRecibidas(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full ${avisoImpresion && avisoImpresion.artes.length > 0 ? 'max-w-md' : 'max-w-sm'} rounded-lg border shadow-xl max-h-[85vh] flex flex-col ${isDark ? 'bg-zinc-900 border-zinc-700 text-zinc-100' : 'bg-white border-gray-200 text-gray-900'}`}
          >
            <div className="p-4 border-b border-current/10">
              <h3 className="text-sm font-semibold">Confirmar recepción</h3>
              <p className={`text-xs mt-0.5 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                {avisoImpresion && avisoImpresion.artes.length > 0
                  ? 'Captura cuántas impresiones llegaron por cada arte. Si falta alguna se crea una Recepción Faltantes automáticamente.'
                  : 'Registra cuántas impresiones llegaron. Se guarda al finalizar la tarea.'}
              </p>
            </div>
            <div className="p-4 space-y-3 overflow-y-auto">
              {avisoImpresion && avisoImpresion.artes.length > 0 ? (
                // Jos 2026-12-07: multi-arte agrupado por carpeta (acordeon
                // por articulo). El nombre del articulo viene de carpetasInfo
                // cuando esta disponible; si no, se busca en pruebasHermanas
                // por carpeta_id y como ultimo recurso se usa "Articulo #id".
                (() => {
                  const renderArteCard = (arte: ArteImpresion, idx: number) => {
                    const pid = arte.pruebaColorId;
                    const sol = arte.numImpresiones;
                    const recStr = (pid != null ? cantidadesRecibidasPorArte.get(pid) : undefined) ?? String(sol);
                    const recNum = Number(recStr);
                    const invalido = recStr.trim() === '' || Number.isNaN(recNum) || recNum < 0;
                    const faltan = !invalido && recNum < sol ? sol - recNum : 0;
                    return (
                      <div
                        key={pid ?? idx}
                        className={`rounded-lg p-2.5 border space-y-2 ${isDark ? 'bg-zinc-800/40 border-zinc-700' : 'bg-gray-50 border-gray-200'}`}
                      >
                        <div className="flex items-start gap-2.5">
                          {arte.arte && (
                            <img src={arte.arte} alt={arte.nombreArte || ''} className={`shrink-0 w-12 h-12 rounded border object-contain ${isDark ? 'bg-zinc-900 border-zinc-700' : 'bg-white border-gray-300'}`} />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className={`text-[11px] font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>
                              {arte.version ? `v${arte.version}` : ''}
                              {arte.nombreArte ? ` · ${arte.nombreArte}` : ''}
                              {!arte.version && !arte.nombreArte ? `Arte #${pid}` : ''}
                            </div>
                            <div className={`text-[10px] ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                              Solicitadas: <span className="font-semibold">{sol}</span>
                            </div>
                          </div>
                        </div>
                        <label className="block">
                          <span className={`text-[11px] font-medium ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>Impresiones recibidas</span>
                          <input
                            type="number"
                            min={0}
                            value={recStr}
                            onChange={(e) => pid != null && setCantidadRecibidaArte(pid, e.target.value)}
                            disabled={recibiendoRecepcion}
                            className={`mt-1 w-full px-2.5 py-1.5 rounded border text-sm ${isDark ? 'bg-zinc-800 border-zinc-700 text-white' : 'bg-white border-gray-300'} focus:outline-none focus:ring-2 focus:ring-emerald-500/50`}
                          />
                        </label>
                        {faltan > 0 && (
                          <div className={`text-[10px] font-medium ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
                            Faltan {faltan} — se incluirá en Recepción Faltantes
                          </div>
                        )}
                      </div>
                    );
                  };
                  // Agrupar artes por carpeta_id.
                  const grupos = new Map<number | null, ArteImpresion[]>();
                  for (const a of avisoImpresion.artes) {
                    const key = a.carpetaId;
                    const arr = grupos.get(key) || [];
                    arr.push(a);
                    grupos.set(key, arr);
                  }
                  // Resolver nombre del articulo para cada carpeta.
                  const nombreCarpeta = (cid: number | null): string => {
                    if (cid == null) return 'Sin artículo';
                    const fromInfo = carpetasInfo.find(c => c.id === cid);
                    if (fromInfo) return fromInfo.nombre;
                    // Fallback: buscar en pruebasHermanas (no tienen nombre
                    // del articulo pero por lo menos marcamos el id).
                    return `Artículo #${cid}`;
                  };
                  return Array.from(grupos.entries()).map(([cid, artesDeCarpeta]) => (
                    <div key={cid ?? 'none'} className={`rounded-lg border ${isDark ? 'bg-fuchsia-500/5 border-fuchsia-500/30' : 'bg-fuchsia-50/60 border-fuchsia-200'}`}>
                      <div className={`px-3 py-2 border-b ${isDark ? 'border-fuchsia-500/20' : 'border-fuchsia-200'}`}>
                        <div className={`text-xs font-semibold ${isDark ? 'text-fuchsia-100' : 'text-fuchsia-900'}`}>{nombreCarpeta(cid)}</div>
                        <div className={`text-[10px] mt-0.5 ${isDark ? 'text-fuchsia-300/70' : 'text-fuchsia-700/80'}`}>
                          {artesDeCarpeta.length} {artesDeCarpeta.length === 1 ? 'arte' : 'artes'}
                        </div>
                      </div>
                      <div className="px-3 py-2 space-y-2">
                        {artesDeCarpeta.map((a, idx) => renderArteCard(a, idx))}
                      </div>
                    </div>
                  ));
                })()
              ) : (
                // Single-arte legacy
                <>
                  {tarea.num_impresiones != null && (
                    <div className={`text-xs ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                      Solicitadas: <span className="font-semibold">{tarea.num_impresiones}</span>
                    </div>
                  )}
                  <label className="block">
                    <span className="text-xs font-medium">Impresiones recibidas</span>
                    <input
                      type="number"
                      min={0}
                      value={cantidadRecibidasInput}
                      onChange={(e) => setCantidadRecibidasInput(e.target.value)}
                      disabled={recibiendoRecepcion}
                      autoFocus
                      className={`mt-1 w-full px-3 py-2 rounded border text-sm ${isDark ? 'bg-zinc-800 border-zinc-700 text-white' : 'bg-white border-gray-300'} focus:outline-none focus:ring-2 focus:ring-emerald-500/50`}
                    />
                  </label>
                </>
              )}
            </div>
            <div className="p-3 border-t border-current/10 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={recibiendoRecepcion}
                onClick={() => setShowConfirmarRecibidas(false)}
                className={`text-xs font-semibold px-3 py-1.5 rounded border ${isDark ? 'border-zinc-700 text-zinc-200 hover:bg-zinc-800' : 'border-gray-300 text-gray-700 hover:bg-gray-50'} disabled:opacity-50`}
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={(() => {
                  if (recibiendoRecepcion) return true;
                  if (avisoImpresion && avisoImpresion.artes.length > 0) {
                    for (const a of avisoImpresion.artes) {
                      if (a.pruebaColorId == null) continue;
                      const s = cantidadesRecibidasPorArte.get(a.pruebaColorId) ?? String(a.numImpresiones);
                      if (s.trim() === '' || Number.isNaN(Number(s)) || Number(s) < 0) return true;
                    }
                    return false;
                  }
                  return cantidadRecibidasInput.trim() === '' || Number.isNaN(Number(cantidadRecibidasInput)) || Number(cantidadRecibidasInput) < 0;
                })()}
                onClick={async () => {
                  const cantidad = Number(cantidadRecibidasInput) || 0;
                  await handleMarcarRecibida(cantidad);
                  setShowConfirmarRecibidas(false);
                }}
                className={`text-xs font-semibold px-3 py-1.5 rounded border inline-flex items-center gap-1 ${isDark ? 'border-emerald-500/60 text-emerald-100 bg-emerald-500/20 hover:bg-emerald-500/30' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'} disabled:opacity-50 disabled:cursor-not-allowed`}
              >
                {recibiendoRecepcion ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
                Confirmar recepción
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Sub-modal: pedido de impresión desde Seguimiento ──────────────────
// Crea una tarea tipo 'Impresión' en la campaña con los datos de la prueba
// (arte, circuito, num_impresiones). Reusa POST /campanas/:id/tareas.
// Jos 2026-11-27: soporta modo batch — cuando la tarea Seguimiento abarca N
// artes aprobados, el submodal muestra un input de # impresiones POR CADA
// arte y crea N tareas Impresión individuales (cada una con su pruebaColorId
// singular para que siga el flujo independiente de cada arte).
function PedidoImpresionSubmodal({
  prueba,
  pruebasBatch,
  cara,
  tareaSeguimientoId,
  tareaSeguimientoIds,
  carpetaInfo,
  carpetasInfo,
  isDark,
  onClose,
  onCreated,
}: {
  prueba: PruebaColor;
  // Jos 2026-11-27: en batch, lista de pruebas aprobadas que cubre la tarea
  // Seguimiento (>=2 artes). Si está indefinido o length<=1 se comporta como
  // antes (un solo arte = `prueba`).
  pruebasBatch?: PruebaColor[];
  cara: SolicitudCara | null;
  // Jos 2026-11-12: id de la tarea Seguimiento desde la que se abrió el
  // submodal. Al crear el pedido de impresión la marcamos Atendido para
  // que el seguimiento se cierre automáticamente (Akary: "la de seguimiento
  // que se marque como atendida después de crear la tarea de impresión").
  tareaSeguimientoId: number | null;
  // Jos 2026-12-07: cuando el submodal se abre desde la vista de la Solicitud
  // (fuera del modal de Seguimiento), los artes pueden venir de varias
  // Seguimientos pendientes. Este array lleva los IDs a marcar como Atendido.
  tareaSeguimientoIds?: number[];
  // Jos 2026-12-01 (Fase 6): si la Seguimiento viene de una carpeta
  // (multi-carpeta), propagamos la info a la tarea Impresión que creamos
  // para que el modal de Impresion/Recepcion muestre el bloque de carpeta.
  // El enlace cliente NO se propaga (queda atrás en el flujo de revisión).
  carpetaInfo?: { id: number; nombre: string; enlaceInterno: string | null } | null;
  // Jos 2026-12-07: lista de TODAS las carpetas de la tarea batch, cuando
  // Seguimiento abarca >1 articulo. El submodal agrupa los artes por
  // carpeta y pinta un acordeon por articulo, en lugar de una lista plana.
  // Cada tarea Impresion creada lleva la carpeta correcta del arte.
  carpetasInfo?: Array<{ id: number; nombre: string; enlaceInterno: string | null }>;
  isDark: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const queryClient = useQueryClient();
  // Lista efectiva de pruebas a imprimir: en batch son >=2, en single es solo
  // la prueba del submodal (envoltorio para unificar el render y el handler).
  const pruebasAImprimir: PruebaColor[] = (pruebasBatch && pruebasBatch.length > 1)
    ? pruebasBatch
    : [prueba];
  const esBatch = pruebasAImprimir.length > 1;
  // Map pruebaId -> num_impresiones. Default 1 por arte.
  const [cantidadesPorArte, setCantidadesPorArte] = useState<Map<number, number>>(() => {
    const m = new Map<number, number>();
    for (const p of pruebasAImprimir) m.set(p.id, 1);
    return m;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setCantidad = (pruebaId: number, valor: number) => {
    setCantidadesPorArte(prev => {
      const next = new Map(prev);
      next.set(pruebaId, Math.max(1, valor || 1));
      return next;
    });
  };
  const handleCrear = async () => {
    const campaniaId = prueba.campania_id;
    if (!campaniaId) { setError('La prueba no está vinculada a una campaña'); return; }
    for (const p of pruebasAImprimir) {
      const n = cantidadesPorArte.get(p.id) ?? 1;
      if (!n || n < 1) { setError(`Captura al menos 1 impresión para "${p.nombre_arte || `Prueba #${p.id}`}"`); return; }
    }
    setSaving(true);
    setError(null);
    try {
      // Jos 2026-12-07: ahora se crea UNA sola tarea tipo 'Impresión'
      // que agrupa TODOS los artes aprobados seleccionados. El contenido
      // trae esMultiCarpeta + carpetas[] + artes[] (con pruebaColorId,
      // carpetaId, numImpresiones por arte) para que el modal pinte
      // acordeones por articulo. tarea.num_impresiones = suma total,
      // ids_reservas = CSV de todos los circuitos involucrados.
      const sumaImpresiones = pruebasAImprimir.reduce((acc, p) => acc + (cantidadesPorArte.get(p.id) ?? 1), 0);
      const circuitoIds = Array.from(new Set(
        pruebasAImprimir
          .map(p => (cara?.id || p.sc_id))
          .filter((id): id is number => typeof id === 'number' && id > 0),
      ));
      const carpetaIdsInvolucrados = Array.from(new Set(
        pruebasAImprimir
          .map(p => p.carpeta_id)
          .filter((id): id is number => typeof id === 'number' && id > 0),
      ));
      const carpetasEnTarea = carpetasInfo
        ? carpetasInfo.filter(c => carpetaIdsInvolucrados.includes(c.id))
        : (carpetaInfo && carpetaIdsInvolucrados.includes(carpetaInfo.id) ? [carpetaInfo] : []);
      const esMultiArte = pruebasAImprimir.length > 1;
      const tituloSuffix = esMultiArte
        ? `${pruebasAImprimir.length} artes`
        : (pruebasAImprimir[0].nombre_arte || `Prueba #${pruebasAImprimir[0].id}`);
      const titulo = `Pedido de impresión - ${tituloSuffix}`;
      const descripcion = esMultiArte
        ? `Pedido de impresión generado desde Seguimiento Prueba de color (${pruebasAImprimir.length} artes).${cara?.articulo ? ` Circuito: ${cara.articulo}.` : ''}`
        : `Pedido de impresión generado desde Seguimiento Prueba de color #${pruebasAImprimir[0].id}.${pruebasAImprimir[0].nombre_arte ? ` Arte: ${pruebasAImprimir[0].nombre_arte}.` : ''}${cara?.articulo ? ` Circuito: ${cara.articulo}.` : ''}`;
      // Fallback para single-arte: mantener legacy pruebaColorId + carpetaId singular.
      const primerArte = pruebasAImprimir[0];
      const carpetaUnica = esMultiArte
        ? null
        : (primerArte.carpeta_id && carpetasInfo
            ? carpetasInfo.find(c => c.id === primerArte.carpeta_id) || null
            : (carpetaInfo || null));
      const contenido: Record<string, unknown> = {
        // Legacy singular — para single-arte el modal lee pruebaColorId y
        // listarTareas filtra por el. En multi-arte usa pruebaColorIds.
        ...(esMultiArte
          ? {
              pruebaColorIds: pruebasAImprimir.map(p => p.id),
              esMultiCarpeta: carpetasEnTarea.length > 1,
              carpetas: carpetasEnTarea.map(c => ({
                id: c.id,
                nombre: c.nombre,
                enlaceCliente: null,
                enlaceInterno: c.enlaceInterno,
              })),
              artes: pruebasAImprimir.map(p => ({
                pruebaColorId: p.id,
                carpetaId: p.carpeta_id ?? null,
                numImpresiones: cantidadesPorArte.get(p.id) ?? 1,
              })),
            }
          : {
              pruebaColorId: primerArte.id,
              ...(carpetaUnica ? {
                carpetaId: carpetaUnica.id,
                carpetaNombre: carpetaUnica.nombre,
                enlaceInterno: carpetaUnica.enlaceInterno,
                carpetas: [{
                  id: carpetaUnica.id,
                  nombre: carpetaUnica.nombre,
                  enlaceCliente: null,
                  enlaceInterno: carpetaUnica.enlaceInterno,
                }],
              } : {}),
            }),
      };
      await campanasService.createTarea(campaniaId, {
        titulo,
        descripcion,
        tipo: 'Impresión',
        num_impresiones: sumaImpresiones,
        ids_reservas: circuitoIds.length > 0 ? circuitoIds.join(',') : undefined,
        evidencia: primerArte.archivo || undefined,
        contenido: JSON.stringify(contenido),
      });
      // Jos 2026-12-07: ya NO se marcan las Seguimientos como Atendido
      // automáticamente al crear el pedido. El asesor debe finalizar cada
      // Seguimiento manualmente desde su propio botón "Finalizar" en el
      // modal (la UI de checkboxes ya exige que esten Atendidas para poder
      // llegar a crear el pedido, pero si queda alguna sin finalizar el
      // usuario la cierra individualmente).
      // Jos 2026-11-12: tras crear el pedido, refrescar las listas de tareas
      // para que la tarea nueva (tipo 'Impresion') aparezca sin recargar.
      queryClient.invalidateQueries({ queryKey: ['tareas-campana', campaniaId] });
      queryClient.invalidateQueries({ queryKey: ['campanas', campaniaId, 'tareas'] });
      for (const p of pruebasAImprimir) {
        queryClient.invalidateQueries({ queryKey: ['pruebas-color', 'tareas', p.id] });
      }
      queryClient.invalidateQueries({ queryKey: ['pruebas-color', 'propuesta', prueba.propuesta_id] });
      queryClient.invalidateQueries({ queryKey: ['pruebas-color'] });
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al crear pedido de impresión');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/70"
      onClick={(e) => { e.stopPropagation(); onClose(); }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-md rounded-xl shadow-2xl border overflow-hidden flex flex-col max-h-[90vh] ${isDark ? 'bg-zinc-900 border-zinc-700' : 'bg-white border-gray-200'}`}
      >
        <div className={`shrink-0 px-4 py-3 border-b flex items-center justify-between ${isDark ? 'border-zinc-800' : 'border-gray-200'}`}>
          <div className="flex items-center gap-2">
            <Printer className={`h-4 w-4 ${isDark ? 'text-indigo-300' : 'text-indigo-600'}`} />
            <div>
              <div className={`text-sm font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>Crear pedido de impresión</div>
              <div className={`text-[10px] ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                Campaña #{prueba.campania_id}{esBatch ? ` · ${pruebasAImprimir.length} artes` : ''}
              </div>
            </div>
          </div>
          <button onClick={onClose} className={`p-1 rounded ${isDark ? 'hover:bg-zinc-800 text-zinc-400' : 'hover:bg-gray-100 text-gray-500'}`}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-4 py-3 space-y-3 overflow-y-auto">
          {esBatch && (
            <div className={`text-[11px] rounded px-2 py-1.5 ${isDark ? 'bg-indigo-500/10 text-indigo-200 border border-indigo-500/30' : 'bg-indigo-50 text-indigo-800 border border-indigo-200'}`}>
              Captura cuántas impresiones pedir para cada arte aprobado. Se crea un solo pedido de impresión que agrupa los {pruebasAImprimir.length} artes.
            </div>
          )}
          {/* Jos 2026-12-07: helper para pintar una card de arte (reutilizado
              tanto en flujo plano como dentro de los acordeones por carpeta). */}
          {(() => {
            const renderArte = (p: PruebaColor) => {
              const n = cantidadesPorArte.get(p.id) ?? 1;
              return (
                <div
                  key={p.id}
                  className={`rounded-lg border p-2.5 space-y-2 ${isDark ? 'bg-zinc-800/40 border-zinc-700' : 'bg-gray-50 border-gray-200'}`}
                >
                  <div className="flex items-start gap-2.5">
                    {p.archivo && (
                      <img
                        src={p.archivo}
                        alt={p.nombre_arte || ''}
                        className={`shrink-0 w-14 h-14 rounded border object-contain ${isDark ? 'bg-zinc-900 border-zinc-700' : 'bg-white border-gray-300'}`}
                      />
                    )}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className={`text-[11px] font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>
                        v{p.version} · {p.nombre_arte || `Prueba #${p.id}`}
                      </div>
                      {(p.archivo || p.enlace_externo) && (
                        <a
                          href={p.archivo || p.enlace_externo || '#'}
                          target="_blank"
                          rel="noreferrer"
                          download={p.archivo ? (p.nombre_arte || `arte-prueba-${p.id}`) : undefined}
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded border transition-colors ${isDark ? 'border-emerald-500/60 text-emerald-100 bg-emerald-500/15 hover:bg-emerald-500/25' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'}`}
                        >
                          <Download className="h-3 w-3" /> Descargar arte
                        </a>
                      )}
                    </div>
                  </div>
                  <div>
                    <label className={`text-[11px] font-semibold ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}># de impresiones *</label>
                    <input
                      type="number"
                      min={1}
                      value={n}
                      onChange={(e) => setCantidad(p.id, parseInt(e.target.value) || 1)}
                      className={`mt-1 w-full text-sm rounded-md border px-2.5 py-1.5 outline-none ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 focus:border-indigo-500/60' : 'bg-white border-gray-300 text-gray-900 focus:border-indigo-400'}`}
                    />
                  </div>
                </div>
              );
            };
            // Jos 2026-12-07: SIEMPRE pintar acordeones por articulo, aunque
            // sea 1 sola carpeta. Antes solo lo hacia con >1 carpeta y el
            // flujo single-carpeta quedaba plano sin identificar el articulo.
            if (carpetasInfo && carpetasInfo.length > 0) {
              const porCarpeta = new Map<number, PruebaColor[]>();
              for (const p of pruebasAImprimir) {
                if (p.carpeta_id == null) continue;
                const arr = porCarpeta.get(p.carpeta_id) || [];
                arr.push(p);
                porCarpeta.set(p.carpeta_id, arr);
              }
              return (
                <div className="space-y-2">
                  {carpetasInfo.map(c => {
                    const artes = porCarpeta.get(c.id) || [];
                    if (artes.length === 0) return null;
                    return (
                      <div key={c.id} className={`rounded-lg border ${isDark ? 'bg-fuchsia-500/5 border-fuchsia-500/30' : 'bg-fuchsia-50/60 border-fuchsia-200'}`}>
                        <div className={`px-3 py-2 border-b ${isDark ? 'border-fuchsia-500/20' : 'border-fuchsia-200'}`}>
                          <div className={`text-xs font-semibold ${isDark ? 'text-fuchsia-100' : 'text-fuchsia-900'}`}>{c.nombre}</div>
                          {c.enlaceInterno && (
                            <div className="text-[10px] mt-0.5">
                              <span className={`uppercase tracking-wide font-semibold mr-1 ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>Interno:</span>
                              <a href={c.enlaceInterno} target="_blank" rel="noreferrer" className={`underline truncate inline-block max-w-[300px] align-middle ${isDark ? 'text-fuchsia-300 hover:text-fuchsia-100' : 'text-fuchsia-700 hover:text-fuchsia-900'}`} title={c.enlaceInterno}>
                                {c.enlaceInterno}
                              </a>
                            </div>
                          )}
                        </div>
                        <div className="px-3 py-2 space-y-2">
                          {artes.map(renderArte)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            }
            // Single-carpeta (o sin carpeta): flujo plano original.
            return <>{pruebasAImprimir.map(renderArte)}</>;
          })()}
          {error && (
            <div className={`text-[11px] px-2 py-1 rounded ${isDark ? 'bg-red-500/15 text-red-200 border border-red-500/30' : 'bg-red-50 text-red-700 border border-red-200'}`}>
              {error}
            </div>
          )}
        </div>
        <div className={`shrink-0 px-4 py-3 border-t flex items-center justify-end gap-2 ${isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-gray-200 bg-gray-50/60'}`}>
          <button
            onClick={onClose}
            disabled={saving}
            className={`text-xs font-medium px-3 py-1.5 rounded border transition-colors ${isDark ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-gray-300 text-gray-700 hover:bg-gray-100'} disabled:opacity-50`}
          >
            Cancelar
          </button>
          <button
            onClick={handleCrear}
            disabled={saving}
            className={`text-xs font-semibold px-3 py-1.5 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-indigo-500/60 text-indigo-100 bg-indigo-500/20 hover:bg-indigo-500/30' : 'border-indigo-400 text-indigo-800 bg-indigo-50 hover:bg-indigo-100'} disabled:opacity-50`}
          >
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Printer className="h-3 w-3" />}
            Crear pedido
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Sub-modal: crear recepción desde una tarea Impresión ──────────────
// Jos 2026-11-12: cuando ya se mandó a impresión y el proveedor va a
// entregar las impresiones, desde la tarea Impresión del drawer de Pruebas
// de Color se puede crear una tarea tipo Recepción (el asignado es el mismo
// que la Impresión, no se pregunta de nuevo). Se puede adjuntar PDF de guía
// del proveedor como evidencia.
function RecepcionSubmodal({
  tareaImpresion,
  prueba,
  cara,
  isDark,
  onClose,
  onCreated,
}: {
  tareaImpresion: TareaAsociadaPruebaColor;
  prueba: PruebaColor;
  cara: SolicitudCara | null;
  isDark: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const queryClient = useQueryClient();
  const [guiaPdfFile, setGuiaPdfFile] = useState<File | null>(null);
  const [guiaPdfUrl, setGuiaPdfUrl] = useState<string | null>(null);
  const [guiaUploading, setGuiaUploading] = useState(false);
  const [fechaRecepcion, setFechaRecepcion] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUploadGuia = async (file: File) => {
    setGuiaUploading(true);
    setError(null);
    try {
      const res = await campanasService.uploadTestigoFile(file);
      setGuiaPdfFile(file);
      setGuiaPdfUrl(res.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo subir el PDF');
      setGuiaPdfFile(null);
      setGuiaPdfUrl(null);
    } finally {
      setGuiaUploading(false);
    }
  };

  const handleCrear = async () => {
    const campaniaId = prueba.campania_id;
    if (!campaniaId) { setError('La prueba no está vinculada a una campaña'); return; }
    setSaving(true);
    setError(null);
    try {
      // 1. Marcar la tarea Impresión como Atendido (ya cumplió su propósito,
      //    la Recepción toma el relevo del seguimiento).
      await campanasService.updateTarea(campaniaId, tareaImpresion.id, {
        estatus: 'Atendido',
      });

      // 2. Crear tarea Recepción. Asignado = mismo que la Impresión (feedback
      //    Jos 2026-11-12: "que se siga asignando a la misma persona").
      // Evidencia tipo recepcion_normal + referencia al PDF guía si existe
      // (misma convención que usa TareaSeguimientoPage/CampanaDetailPage).
      const evidenciaObj: Record<string, unknown> = { tipo: 'recepcion_normal' };
      if (guiaPdfUrl) evidenciaObj.guia_pdf = guiaPdfUrl;
      // Jos 2026-12-07: si la Impresión es multi-arte, propagamos TODO
      // (pruebaColorIds + carpetas[] + artes[]) y heredamos ids_reservas
      // tal cual para que la Recepción tenga todos los circuitos.
      let cImp: Record<string, unknown> | null = null;
      try { cImp = tareaImpresion.contenido ? JSON.parse(tareaImpresion.contenido) : null; } catch { /* ignore */ }
      const esMultiArteImp = !!(cImp && Array.isArray(cImp.pruebaColorIds) && (cImp.pruebaColorIds as unknown[]).length > 0 && Array.isArray(cImp.artes));
      let tituloRecep: string;
      let descripcionRecep: string;
      let contenidoRecep: Record<string, unknown>;
      let idsReservasRecep: string | undefined;
      if (esMultiArteImp && cImp) {
        const nArtes = (cImp.pruebaColorIds as number[]).length;
        tituloRecep = `Recepción - ${nArtes} artes`;
        descripcionRecep = `Recepción de impresiones del pedido "${tareaImpresion.titulo || `Impresión #${tareaImpresion.id}`}" (${nArtes} artes).${cara?.articulo ? ` Circuito: ${cara.articulo}.` : ''} Por favor registra la cantidad recibida.`;
        contenidoRecep = {
          pruebaColorIds: cImp.pruebaColorIds,
          esMultiCarpeta: !!cImp.esMultiCarpeta,
          carpetas: cImp.carpetas || [],
          artes: cImp.artes,
          pedidoImpresionTareaId: tareaImpresion.id,
        };
        idsReservasRecep = tareaImpresion.ids_reservas || undefined;
      } else {
        // Single-arte legacy.
        const circuitoId = cara?.id || prueba.sc_id;
        tituloRecep = `Recepción - ${prueba.nombre_arte || `Prueba #${prueba.id}`}`;
        descripcionRecep = `Recepción de impresiones del pedido "${tareaImpresion.titulo || `Impresión #${tareaImpresion.id}`}".${prueba.nombre_arte ? ` Arte: ${prueba.nombre_arte}.` : ''}${cara?.articulo ? ` Circuito: ${cara.articulo}.` : ''} Por favor registra la cantidad recibida.`;
        let carpetaCarry: { carpetaId?: number; carpetaNombre?: string; enlaceInterno?: string | null; carpetas?: unknown } = {};
        if (cImp && cImp.carpetaId && cImp.carpetaNombre) {
          carpetaCarry = {
            carpetaId: cImp.carpetaId as number,
            carpetaNombre: cImp.carpetaNombre as string,
            enlaceInterno: (cImp.enlaceInterno as string | null | undefined) ?? null,
            ...(cImp.carpetas ? { carpetas: cImp.carpetas } : {}),
          };
        }
        contenidoRecep = { pruebaColorId: prueba.id, ...carpetaCarry, pedidoImpresionTareaId: tareaImpresion.id };
        idsReservasRecep = circuitoId ? String(circuitoId) : undefined;
      }

      await campanasService.createTarea(campaniaId, {
        titulo: tituloRecep,
        descripcion: descripcionRecep,
        tipo: 'Recepción',
        asignado: tareaImpresion.asignado || undefined,
        ids_reservas: idsReservasRecep,
        evidencia: JSON.stringify(evidenciaObj),
        contenido: JSON.stringify(contenidoRecep),
        fecha_fin: fechaRecepcion || undefined,
        // Jos 2026-11-12: arrastrar el num_impresiones de la tarea Impresión
        // a la Recepción para que Operaciones vea cuántas debe recibir.
        num_impresiones: tareaImpresion.num_impresiones || undefined,
      });

      // 3. Refrescar las vistas que dependen de la lista de tareas.
      queryClient.invalidateQueries({ queryKey: ['tareas-campana', campaniaId] });
      queryClient.invalidateQueries({ queryKey: ['campanas', campaniaId, 'tareas'] });
      queryClient.invalidateQueries({ queryKey: ['pruebas-color', 'tareas', prueba.id] });
      queryClient.invalidateQueries({ queryKey: ['pruebas-color', 'propuesta', prueba.propuesta_id] });
      queryClient.invalidateQueries({ queryKey: ['pruebas-color'] });
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al crear tarea de recepción');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/70"
      onClick={(e) => { e.stopPropagation(); onClose(); }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-sm rounded-xl shadow-2xl border overflow-hidden ${isDark ? 'bg-zinc-900 border-zinc-700' : 'bg-white border-gray-200'}`}
      >
        <div className={`px-4 py-3 border-b flex items-center justify-between ${isDark ? 'border-zinc-800' : 'border-gray-200'}`}>
          <div className="flex items-center gap-2">
            <ClipboardList className={`h-4 w-4 ${isDark ? 'text-indigo-300' : 'text-indigo-600'}`} />
            <div>
              <div className={`text-sm font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>Crear tarea de recepción</div>
              <div className={`text-[10px] ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
                {tareaImpresion.asignado ? `Asignada a ${tareaImpresion.asignado}` : 'Sin asignado'}
              </div>
            </div>
          </div>
          <button onClick={onClose} className={`p-1 rounded ${isDark ? 'hover:bg-zinc-800 text-zinc-400' : 'hover:bg-gray-100 text-gray-500'}`}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-4 py-3 space-y-3">
          <div className={`text-[11px] rounded px-2 py-1.5 ${isDark ? 'bg-zinc-800/60 text-zinc-300 border border-zinc-700' : 'bg-gray-50 text-gray-600 border border-gray-200'}`}>
            {prueba.nombre_arte || `Prueba #${prueba.id}`}{cara?.articulo ? ` · ${cara.articulo}` : ''}
          </div>
          <div>
            <label className={`text-[11px] font-semibold ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>Fecha estimada de recepción</label>
            <input
              type="date"
              value={fechaRecepcion}
              onChange={(e) => setFechaRecepcion(e.target.value)}
              className={`mt-1 w-full text-sm rounded-md border px-2.5 py-1.5 outline-none ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 focus:border-indigo-500/60 [color-scheme:dark]' : 'bg-white border-gray-300 text-gray-900 focus:border-indigo-400'}`}
            />
          </div>
          <div>
            <label className={`text-[11px] font-semibold ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>Guía del proveedor (PDF opcional)</label>
            {guiaPdfFile && guiaPdfUrl ? (
              <div className={`mt-1 flex items-center gap-2 text-[11px] px-2 py-1.5 rounded border ${isDark ? 'bg-zinc-800/60 text-zinc-200 border-zinc-700' : 'bg-gray-50 text-gray-700 border-gray-200'}`}>
                <FileImage className="h-3.5 w-3.5 flex-shrink-0" />
                <span className="truncate flex-1">{guiaPdfFile.name}</span>
                <button
                  onClick={() => { setGuiaPdfFile(null); setGuiaPdfUrl(null); }}
                  className={`text-[10px] px-1.5 py-0.5 rounded ${isDark ? 'hover:bg-zinc-700 text-zinc-300' : 'hover:bg-gray-200 text-gray-600'}`}
                >
                  Quitar
                </button>
              </div>
            ) : (
              <label className={`mt-1 flex items-center gap-2 text-[11px] px-2 py-1.5 rounded border cursor-pointer ${isDark ? 'bg-zinc-800/40 text-zinc-300 border-zinc-700 hover:bg-zinc-800/60' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'} ${guiaUploading ? 'opacity-50 cursor-not-allowed' : ''}`}>
                <Upload className="h-3.5 w-3.5" />
                <span>{guiaUploading ? 'Subiendo PDF...' : 'Seleccionar PDF'}</span>
                <input
                  type="file"
                  accept="application/pdf"
                  className="hidden"
                  disabled={guiaUploading}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadGuia(f);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
          </div>
          {error && (
            <div className={`text-[11px] px-2 py-1 rounded ${isDark ? 'bg-red-500/15 text-red-200 border border-red-500/30' : 'bg-red-50 text-red-700 border border-red-200'}`}>
              {error}
            </div>
          )}
        </div>
        <div className={`px-4 py-3 border-t flex items-center justify-end gap-2 ${isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-gray-200 bg-gray-50/60'}`}>
          <button
            onClick={onClose}
            disabled={saving || guiaUploading}
            className={`text-xs font-medium px-3 py-1.5 rounded border transition-colors ${isDark ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-gray-300 text-gray-700 hover:bg-gray-100'} disabled:opacity-50`}
          >
            Cancelar
          </button>
          <button
            onClick={handleCrear}
            disabled={saving || guiaUploading}
            className={`text-xs font-semibold px-3 py-1.5 rounded border transition-colors inline-flex items-center gap-1 ${isDark ? 'border-indigo-500/60 text-indigo-100 bg-indigo-500/20 hover:bg-indigo-500/30' : 'border-indigo-400 text-indigo-800 bg-indigo-50 hover:bg-indigo-100'} disabled:opacity-50`}
          >
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <ClipboardList className="h-3 w-3" />}
            Crear recepción
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Chips de selección agrupados por "carpeta" (artículo único) ───────
// Jos 2026-12-01: al seleccionar varios circuitos, el chip que se muestra
// bajo el combobox NO es por circuito individual sino por ARTÍCULO único
// (la "carpeta"/clasificación del flujo nuevo). Si un artículo tiene N
// catorcenas seleccionadas, el chip las agrupa y expande como acordeón.
// Si N=1 queda plano sin chevron. La X de la cabecera quita TODO el
// grupo; la X dentro de cada catorcena quita solo ese circuito.
function CircuitosSeleccionadosAgrupados({
  caras,
  onRemoveOne,
  onRemoveGroup,
  isDark,
  catorcenas = [],
}: {
  caras: SolicitudCara[];
  onRemoveOne: (scId: number) => void;
  onRemoveGroup: (scIds: number[]) => void;
  isDark: boolean;
  // Catálogo de catorcenas para etiquetar "Cat N / año" (Jos 2026-12-03).
  catorcenas?: Catorcena[];
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const grupos = useMemo(() => {
    const map = new Map<string, SolicitudCara[]>();
    for (const c of caras) {
      const key = c.articulo || 'Sin articulo';
      const arr = map.get(key) || [];
      arr.push(c);
      map.set(key, arr);
    }
    const arr = Array.from(map.entries()).map(([articulo, cs]) => {
      const sorted = [...cs].sort((a, b) => (a.inicio_periodo || '').localeCompare(b.inicio_periodo || ''));
      return { articulo, caras: sorted };
    });
    arr.sort((a, b) => a.articulo.localeCompare(b.articulo));
    return arr;
  }, [caras]);

  if (grupos.length === 0) return null;

  const toggle = (k: string) => setExpanded(prev => {
    const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n;
  });

  return (
    <div className="mt-2 flex flex-wrap gap-1.5 w-full">
      {grupos.map(g => {
        const primero = g.caras[0];
        const n = g.caras.length;
        const isExpanded = expanded.has(g.articulo);
        const plaza = primero.plaza || primero.ciudad || primero.estados || 'Sin plaza';
        // Cuenta catorcenas UNICAS (por rango de fechas). Varios circuitos del
        // mismo artículo pueden caer en la misma catorcena (ej. parabuses de
        // la misma cat 16/2026): queremos distinguir "2 circuitos / 1
        // catorcena" vs "2 catorcenas distintas".
        const periodosUnicos = new Set<string>();
        for (const c of g.caras) {
          if (c.inicio_periodo && c.fin_periodo) {
            periodosUnicos.add(`${c.inicio_periodo}|${c.fin_periodo}`);
          }
        }
        const kCat = periodosUnicos.size;
        // Label resumen:
        //  - 1 circuito: solo periodo
        //  - N circuitos, 1 catorcena: "N circuitos · {periodo}"
        //  - N circuitos, K catorcenas (K<N): "N circ · K cat"
        //  - N circuitos, K=N catorcenas: "N catorcenas"
        const periodo = formatPeriodo(primero.inicio_periodo, primero.fin_periodo);
        // Jos 2026-12-03: mostrar el nombre de la catorcena ("Cat 3 / 2027"),
        // no solo las fechas de inicio y fin; las fechas quedan de respaldo.
        const catLabel = etiquetaCatorcena(primero.inicio_periodo, primero.fin_periodo, catorcenas) || periodo;
        let resumen: string;
        if (n === 1) resumen = catLabel || '';
        else if (kCat === 1) resumen = catLabel ? `${n} circuitos · ${catLabel}` : `${n} circuitos`;
        else if (kCat === n) resumen = `${n} catorcenas`;
        else resumen = `${n} circuitos · ${kCat} catorcenas`;
        return (
          <div
            key={g.articulo}
            className={`rounded-md border overflow-hidden w-full ${isDark ? 'bg-fuchsia-500/10 border-fuchsia-500/40' : 'bg-fuchsia-50 border-fuchsia-200'}`}
          >
            <div className="flex items-center gap-1.5 px-2 py-1 min-w-0">
              {n > 1 && (
                <button
                  type="button"
                  onClick={() => toggle(g.articulo)}
                  className={`shrink-0 p-0.5 rounded ${isDark ? 'text-fuchsia-200 hover:bg-fuchsia-500/20' : 'text-fuchsia-700 hover:bg-fuchsia-100'}`}
                  title={isExpanded ? 'Colapsar' : 'Expandir catorcenas'}
                  aria-label={isExpanded ? 'Colapsar' : 'Expandir'}
                >
                  <ChevronDown className={`h-3 w-3 transition-transform ${isExpanded ? '' : '-rotate-90'}`} />
                </button>
              )}
              <span className={`shrink-0 text-[11px] font-semibold ${isDark ? 'text-fuchsia-100' : 'text-fuchsia-800'}`}>
                {g.articulo}
              </span>
              <span
                className={`text-[10px] truncate min-w-0 ${isDark ? 'text-fuchsia-300/80' : 'text-fuchsia-600'}`}
                title={[primero.formato, plaza].filter(Boolean).join(' · ')}
              >
                {primero.formato ? `${primero.formato} · ` : ''}{plaza}
              </span>
              {resumen && (
                <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded ${isDark ? 'bg-fuchsia-500/20 text-fuchsia-100' : 'bg-fuchsia-100 text-fuchsia-800'}`}>
                  {resumen}
                </span>
              )}
              <button
                type="button"
                onClick={() => onRemoveGroup(g.caras.map(c => c.id))}
                className={`shrink-0 ml-auto ${isDark ? 'text-fuchsia-200 hover:text-fuchsia-50' : 'text-fuchsia-700 hover:text-fuchsia-900'}`}
                title={n > 1 ? `Quitar artículo (${n} circuitos)` : 'Quitar'}
                aria-label="Quitar"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            {n > 1 && isExpanded && (
              <div className={`px-2 py-1 border-t ${isDark ? 'border-fuchsia-500/30 bg-fuchsia-500/5' : 'border-fuchsia-200 bg-fuchsia-50/50'}`}>
                <div className="flex flex-col gap-0.5">
                  {g.caras.map(c => {
                    const periodoC = formatPeriodo(c.inicio_periodo, c.fin_periodo);
                    const catC = etiquetaCatorcena(c.inicio_periodo, c.fin_periodo, catorcenas);
                    return (
                      <div key={c.id} className="flex items-center gap-1.5 text-[10px]">
                        <span className={`font-medium ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-700'}`}>#{c.id}</span>
                        <span className={isDark ? 'text-fuchsia-100' : 'text-fuchsia-800'} title={periodoC || undefined}>
                          {catC || periodoC || 'Sin catorcena'}
                        </span>
                        <button
                          type="button"
                          onClick={() => onRemoveOne(c.id)}
                          className={`ml-auto ${isDark ? 'text-fuchsia-300 hover:text-fuchsia-100' : 'text-fuchsia-600 hover:text-fuchsia-900'}`}
                          title="Quitar este circuito"
                          aria-label="Quitar circuito"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Combobox de circuitos con búsqueda ─────────────────────────────────
// Jos 2026-12-01: rediseñado. Antes era un listado plano con buscador. Ahora
// agrupa por catorcena (desc por catorcena), permite filtrar por plaza y
// formato con chips rápidos, y expone "Seleccionar todos" por grupo y global
// — siempre respetando el filtro visible. Objetivo: dar al usuario una vista
// jerárquica tipo "carpetas" (catorcena → circuitos) para escoger lotes
// grandes de artículos sin ir uno por uno.
function CircuitoCombobox({
  caras,
  catorcenas,
  isLoading,
  selectedIds,
  onToggle,
  onToggleBulk,
  onClear,
  isDark,
}: {
  caras: SolicitudCara[];
  catorcenas: Catorcena[];
  isLoading: boolean;
  selectedIds: number[];
  onToggle: (id: number) => void;
  // Jos 2026-12-01: selección/deselección masiva. selected=true agrega los
  // ids; selected=false los quita.
  onToggleBulk: (ids: number[], selected: boolean) => void;
  onClear: () => void;
  isDark: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Filtros quick-select. Set vacío = sin filtro (muestra todo).
  const [plazaFilter, setPlazaFilter] = useState<Set<string>>(new Set());
  const [formatoFilter, setFormatoFilter] = useState<Set<string>>(new Set());
  // Catorcenas colapsadas. Por defecto TODAS expandidas: el usuario puede
  // colapsar manualmente si la lista crece. Clave: "<numero>-<anio>".
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Reposicionar el panel via getBoundingClientRect + position:fixed cada vez
  // que abre — asi nunca se corta por overflow del modal contenedor.
  // Feedback usuario 2026-09-25.
  // Jos 2026-12-01: el panel creció con filtros y agrupación — reservar min
  // 360px cuando hay espacio para que no quede apretado.
  const positionPanel = () => {
    if (!btnRef.current) return;
    const rect = btnRef.current.getBoundingClientRect();
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const spaceBelow = vh - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUp = spaceBelow < 360 && spaceAbove > spaceBelow;
    const available = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.min(Math.max(220, available), vh - 16);
    const maxPanelWidth = vw - 16;
    const panelWidth = Math.min(Math.max(rect.width, 360), maxPanelWidth);
    const panelLeft = Math.min(rect.left, vw - panelWidth - 8);
    setPanelStyle({
      position: 'fixed',
      left: Math.max(8, panelLeft),
      width: panelWidth,
      top: openUp ? undefined : rect.bottom + 4,
      bottom: openUp ? vh - rect.top + 4 : undefined,
      maxHeight,
    });
  };

  useEffect(() => {
    if (!open) return;
    positionPanel();
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideContainer = containerRef.current?.contains(target);
      const insidePanel = panelRef.current?.contains(target);
      if (!insideContainer && !insidePanel) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onResize = () => positionPanel();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [open]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedCount = selectedIds.length;

  // Jos 2026-12-01: resolver numero de catorcena desde el catalogo. Si no
  // viene o no coincide, cae al rango de fechas como fallback ("Sin cat").
  const catorcenaDe = (c: SolicitudCara): { num: number | null; anio: number | null; label: string } => {
    const ini = c.inicio_periodo;
    if (!ini || !catorcenas.length) {
      const fallback = formatPeriodo(c.inicio_periodo, c.fin_periodo);
      return { num: null, anio: null, label: fallback ? `Periodo ${fallback}` : 'Sin catorcena' };
    }
    const d = new Date(ini);
    const match = catorcenas.find(ct => {
      const start = new Date(ct.fecha_inicio);
      const end = new Date(ct.fecha_fin);
      return d >= start && d <= end;
    });
    if (!match) {
      const fallback = formatPeriodo(c.inicio_periodo, c.fin_periodo);
      return { num: null, anio: null, label: fallback ? `Periodo ${fallback}` : 'Sin catorcena' };
    }
    return { num: match.numero_catorcena, anio: match.a_o, label: `Catorcena ${match.numero_catorcena} / ${match.a_o}` };
  };

  // Plazas/formatos únicos del universo completo — para los chips de filtro.
  const plazasUnicas = useMemo(() => {
    const s = new Set<string>();
    for (const c of caras) {
      const p = c.plaza || c.ciudad || c.estados;
      if (p) s.add(p);
    }
    return Array.from(s).sort();
  }, [caras]);
  const formatosUnicos = useMemo(() => {
    const s = new Set<string>();
    for (const c of caras) { if (c.formato) s.add(c.formato); }
    return Array.from(s).sort();
  }, [caras]);

  // Filtrado combinando query + plaza + formato.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return caras.filter(c => {
      if (q) {
        const parts = [
          String(c.id), c.articulo || '', c.formato || '',
          c.plaza || '', c.ciudad || '', c.estados || '', c.tipo || '',
        ].join(' ').toLowerCase();
        if (!parts.includes(q)) return false;
      }
      if (plazaFilter.size > 0) {
        const p = c.plaza || c.ciudad || c.estados || '';
        if (!plazaFilter.has(p)) return false;
      }
      if (formatoFilter.size > 0) {
        if (!formatoFilter.has(c.formato || '')) return false;
      }
      return true;
    });
  }, [caras, query, plazaFilter, formatoFilter]);

  // Agrupar por catorcena, ordenar numero asc dentro del año, años asc.
  // Dentro de cada grupo ordenar por formato > plaza > articulo.
  const grupos = useMemo(() => {
    type Grupo = { key: string; label: string; num: number | null; anio: number | null; caras: SolicitudCara[] };
    const map = new Map<string, Grupo>();
    for (const c of filtered) {
      const info = catorcenaDe(c);
      const key = info.num != null ? `${info.anio}-${String(info.num).padStart(2, '0')}` : `zz-${c.inicio_periodo || c.id}`;
      let g = map.get(key);
      if (!g) {
        g = { key, label: info.label, num: info.num, anio: info.anio, caras: [] };
        map.set(key, g);
      }
      g.caras.push(c);
    }
    const arr = Array.from(map.values());
    arr.sort((a, b) => a.key.localeCompare(b.key));
    for (const g of arr) {
      g.caras.sort((a, b) => {
        const f = (a.formato || '').localeCompare(b.formato || '');
        if (f !== 0) return f;
        const p = (a.plaza || a.ciudad || '').localeCompare(b.plaza || b.ciudad || '');
        if (p !== 0) return p;
        return (a.articulo || '').localeCompare(b.articulo || '');
      });
    }
    return arr;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, catorcenas]);

  const togglePlaza = (p: string) => setPlazaFilter(prev => {
    const n = new Set(prev); if (n.has(p)) n.delete(p); else n.add(p); return n;
  });
  const toggleFormato = (f: string) => setFormatoFilter(prev => {
    const n = new Set(prev); if (n.has(f)) n.delete(f); else n.add(f); return n;
  });
  const toggleGroup = (key: string) => setCollapsedGroups(prev => {
    const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n;
  });
  const clearFilters = () => { setPlazaFilter(new Set()); setFormatoFilter(new Set()); setQuery(''); };

  // IDs visibles (después de todos los filtros). Base para "Seleccionar todos".
  const visibleIds = useMemo(() => filtered.map(c => c.id), [filtered]);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedSet.has(id));

  const labelFor = (c: SolicitudCara) =>
    `#${c.id} — ${c.articulo || 'Sin articulo'} · ${c.formato || 'Sin formato'} · ${c.plaza || c.ciudad || c.estados || 'Sin plaza'}`;

  const btnCls = `w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm text-left ${
    isDark ? 'bg-zinc-800 border-zinc-700 text-white hover:bg-zinc-800/80'
           : 'bg-white border-gray-300 text-gray-900 hover:bg-gray-50'
  }`;
  const panelCls = `z-[200] rounded-lg border shadow-xl flex flex-col overflow-hidden ${
    isDark ? 'bg-zinc-900 border-zinc-700' : 'bg-white border-gray-200'
  }`;
  const searchCls = `w-full bg-transparent outline-none text-sm ${
    isDark ? 'text-white placeholder:text-zinc-500' : 'text-gray-900 placeholder:text-gray-400'
  }`;
  const chipCls = (active: boolean) =>
    `inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] border transition-colors whitespace-nowrap ${
      active
        ? (isDark ? 'bg-fuchsia-500/20 border-fuchsia-500/60 text-fuchsia-200' : 'bg-fuchsia-100 border-fuchsia-400 text-fuchsia-800')
        : (isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:bg-zinc-700' : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50')
    }`;

  const btnLabel = selectedCount === 0
    ? (isLoading ? 'Cargando circuitos...' : 'Selecciona uno o varios artículos...')
    : (selectedCount === 1
        ? labelFor(caras.find(c => c.id === selectedIds[0]) || caras[0])
        : `${selectedCount} artículos seleccionados`);

  const filtrosActivos = plazaFilter.size + formatoFilter.size + (query.trim() ? 1 : 0);

  return (
    <div ref={containerRef} className="relative">
      <button ref={btnRef} type="button" onClick={() => setOpen(o => !o)} className={btnCls}>
        <span className={`truncate ${selectedCount === 0 ? (isDark ? 'text-zinc-500' : 'text-gray-400') : ''}`}>
          {btnLabel}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {selectedCount > 0 && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); onClear(); setOpen(false); setQuery(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onClear(); setOpen(false); setQuery(''); } }}
              className={`p-0.5 rounded cursor-pointer ${isDark ? 'hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200' : 'hover:bg-gray-200 text-gray-500 hover:text-gray-700'}`}
              title="Quitar todos los artículos"
              aria-label="Quitar todos los artículos seleccionados"
            >
              <X className="h-3.5 w-3.5" />
            </span>
          )}
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''} ${isDark ? 'text-zinc-500' : 'text-gray-400'}`} />
        </div>
      </button>

      {open && (
        <div ref={panelRef} className={panelCls} style={panelStyle}>
          {/* Buscador */}
          <div className={`flex items-center gap-2 px-3 py-2 border-b flex-shrink-0 ${isDark ? 'border-zinc-800' : 'border-gray-200'}`}>
            <Search className={`h-4 w-4 shrink-0 ${isDark ? 'text-zinc-500' : 'text-gray-400'}`} />
            <input
              ref={inputRef}
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Buscar por #ID, artículo, formato, plaza..."
              className={searchCls}
            />
            {(query || filtrosActivos > 0) && (
              <button
                type="button"
                onClick={clearFilters}
                className={`text-[10px] px-1.5 py-0.5 rounded ${isDark ? 'text-zinc-500 hover:text-zinc-200 hover:bg-zinc-700' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-100'}`}
                title="Limpiar búsqueda y filtros"
              >
                Limpiar
              </button>
            )}
          </div>

          {/* Filtros rápidos: plaza + formato */}
          {(plazasUnicas.length > 1 || formatosUnicos.length > 1) && (
            <div className={`px-3 py-2 border-b flex flex-col gap-1.5 flex-shrink-0 ${isDark ? 'border-zinc-800' : 'border-gray-200'}`}>
              {plazasUnicas.length > 1 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className={`text-[10px] font-medium ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>Plaza:</span>
                  {plazasUnicas.map(p => (
                    <button key={p} type="button" onClick={() => togglePlaza(p)} className={chipCls(plazaFilter.has(p))}>
                      {p}
                    </button>
                  ))}
                </div>
              )}
              {formatosUnicos.length > 1 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className={`text-[10px] font-medium ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>Formato:</span>
                  {formatosUnicos.map(f => (
                    <button key={f} type="button" onClick={() => toggleFormato(f)} className={chipCls(formatoFilter.has(f))}>
                      {f}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* "Seleccionar todos (visibles)" */}
          {!isLoading && visibleIds.length > 0 && (
            <div className={`px-3 py-1.5 border-b flex items-center justify-between gap-2 flex-shrink-0 ${isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-gray-200 bg-gray-50'}`}>
              <button
                type="button"
                onClick={() => onToggleBulk(visibleIds, !allVisibleSelected)}
                className={`flex items-center gap-1.5 text-[11px] font-medium ${isDark ? 'text-fuchsia-200 hover:text-fuchsia-100' : 'text-fuchsia-700 hover:text-fuchsia-900'}`}
                title={allVisibleSelected ? 'Deseleccionar todos los visibles' : 'Seleccionar todos los visibles'}
              >
                <span className={`w-3.5 h-3.5 shrink-0 rounded border flex items-center justify-center ${
                  allVisibleSelected
                    ? (isDark ? 'bg-fuchsia-600 border-fuchsia-600' : 'bg-fuchsia-600 border-fuchsia-600')
                    : (isDark ? 'border-zinc-600' : 'border-gray-400')
                }`}>
                  {allVisibleSelected && <Check className="h-2.5 w-2.5 text-white" />}
                </span>
                {allVisibleSelected ? `Deseleccionar todos (${visibleIds.length})` : `Seleccionar todos (${visibleIds.length})`}
              </button>
              <span className={`text-[10px] ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>
                {filtered.length} de {caras.length}
              </span>
            </div>
          )}

          {/* Listado agrupado por catorcena */}
          <div className="flex-1 min-h-0 overflow-y-auto py-1">
            {isLoading && (
              <div className={`px-3 py-4 text-xs text-center flex items-center justify-center gap-2 ${isDark ? 'text-zinc-500' : 'text-gray-400'}`}>
                <Loader2 className="h-3 w-3 animate-spin" /> Cargando circuitos...
              </div>
            )}
            {!isLoading && filtered.length === 0 && (
              <div className={`px-3 py-4 text-xs text-center ${isDark ? 'text-zinc-500' : 'text-gray-400'}`}>
                {caras.length === 0 ? 'La propuesta no tiene circuitos.' : 'Sin coincidencias con los filtros.'}
              </div>
            )}
            {grupos.map(g => {
              const collapsed = collapsedGroups.has(g.key);
              const groupIds = g.caras.map(c => c.id);
              const groupSelectedCount = groupIds.filter(id => selectedSet.has(id)).length;
              const groupAllSelected = groupSelectedCount === groupIds.length;
              return (
                <div key={g.key} className={`mb-1 ${isDark ? 'border-b border-zinc-800/60 last:border-b-0' : 'border-b border-gray-100 last:border-b-0'}`}>
                  <div className={`flex items-center gap-2 px-2 py-1.5 ${isDark ? 'bg-zinc-800/60' : 'bg-gray-50'}`}>
                    <button
                      type="button"
                      onClick={() => toggleGroup(g.key)}
                      className={`shrink-0 p-0.5 rounded ${isDark ? 'text-zinc-400 hover:bg-zinc-700' : 'text-gray-500 hover:bg-gray-200'}`}
                      aria-label={collapsed ? 'Expandir grupo' : 'Colapsar grupo'}
                    >
                      <ChevronDown className={`h-3.5 w-3.5 transition-transform ${collapsed ? '-rotate-90' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleBulk(groupIds, !groupAllSelected)}
                      className={`flex items-center gap-1.5 flex-1 min-w-0 text-left ${isDark ? 'text-zinc-200' : 'text-gray-800'}`}
                      title={groupAllSelected ? 'Deseleccionar grupo' : 'Seleccionar grupo'}
                    >
                      <span className={`w-3.5 h-3.5 shrink-0 rounded border flex items-center justify-center ${
                        groupAllSelected
                          ? (isDark ? 'bg-fuchsia-600 border-fuchsia-600' : 'bg-fuchsia-600 border-fuchsia-600')
                          : groupSelectedCount > 0
                            ? (isDark ? 'bg-fuchsia-600/40 border-fuchsia-600' : 'bg-fuchsia-200 border-fuchsia-500')
                            : (isDark ? 'border-zinc-600' : 'border-gray-400')
                      }`}>
                        {groupAllSelected && <Check className="h-2.5 w-2.5 text-white" />}
                        {!groupAllSelected && groupSelectedCount > 0 && (
                          <span className={`block h-1.5 w-1.5 rounded-sm ${isDark ? 'bg-fuchsia-300' : 'bg-fuchsia-700'}`} />
                        )}
                      </span>
                      <span className={`text-[11px] font-semibold truncate ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>
                        {g.label}
                      </span>
                      <span className={`ml-auto shrink-0 text-[10px] px-1.5 py-0.5 rounded ${isDark ? 'bg-zinc-700 text-zinc-300' : 'bg-gray-200 text-gray-600'}`}>
                        {groupSelectedCount}/{groupIds.length}
                      </span>
                    </button>
                  </div>
                  {!collapsed && g.caras.map(c => {
                    const isSel = selectedSet.has(c.id);
                    const periodo = formatPeriodo(c.inicio_periodo, c.fin_periodo);
                    return (
                      <button
                        type="button"
                        key={c.id}
                        onClick={() => onToggle(c.id)}
                        className={`w-full text-left px-3 py-1.5 text-xs flex items-start gap-2 transition-colors ${
                          isSel
                            ? (isDark ? 'bg-fuchsia-500/15 text-fuchsia-200' : 'bg-fuchsia-50 text-fuchsia-900')
                            : (isDark ? 'text-zinc-200 hover:bg-zinc-800' : 'text-gray-800 hover:bg-gray-50')
                        }`}
                      >
                        <span className={`w-4 h-4 shrink-0 mt-0.5 rounded border flex items-center justify-center ${
                          isSel
                            ? (isDark ? 'bg-fuchsia-600 border-fuchsia-600' : 'bg-fuchsia-600 border-fuchsia-600')
                            : (isDark ? 'border-zinc-600' : 'border-gray-300')
                        }`}>
                          {isSel && <Check className="h-3 w-3 text-white" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="truncate block">
                            <span className={`font-medium ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-700'}`}>#{c.id}</span>
                            {' — '}
                            <span>{c.articulo || 'Sin articulo'}</span>
                          </span>
                          <span className={`block mt-0.5 text-[10px] ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>
                            {c.formato || 'Sin formato'} · {c.plaza || c.ciudad || c.estados || 'Sin plaza'}
                            {periodo && ` · ${periodo}`}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>

          {/* Footer con contador */}
          <div className={`px-3 py-1.5 text-[10px] border-t flex items-center justify-between ${isDark ? 'border-zinc-800 text-zinc-500' : 'border-gray-200 text-gray-400'}`}>
            <span>{selectedCount} seleccionado(s) · {filtered.length}/{caras.length} visibles</span>
            {selectedCount > 0 && (
              <button
                type="button"
                onClick={() => { onClear(); setQuery(''); }}
                className={isDark ? 'text-zinc-400 hover:text-zinc-200' : 'text-gray-500 hover:text-gray-700'}
              >
                Quitar selección
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Modal de atención de tarea de Revisión en BATCH ────────────────────
// Jos 2026-11-24: cuando una tarea de Revisión agrupa N artes (varios artes
// del mismo circuito solicitados en un solo lote), este modal reemplaza al
// AtenderTareaModal individual. Diseño aprueba/rechaza cada arte por
// separado o en masivo; la tarea solo se cierra cuando TODOS están
// resueltos (lo hace el back automáticamente al llegar al último).
function AtenderRevisionBatchModal({
  tarea,
  pruebas: pruebasAll,
  isLoadingPruebas,
  cara,
  isDark,
  puedeRevisar,
  onClose,
  onResolverArte,
  isSaving,
}: {
  tarea: TareaAsociadaPruebaColor;
  pruebas: PruebaColor[];
  isLoadingPruebas: boolean;
  cara: SolicitudCara | null;
  isDark: boolean;
  puedeRevisar: boolean;
  onClose: () => void;
  onResolverArte: (
    pruebaIdObjetivo: number,
    accion: 'aprobar' | 'rechazar',
    opts?: { comentario?: string; archivo_adjunto?: string | null; enlace_adjunto?: string | null; referencia_adjunto?: string | null },
  ) => Promise<void>;
  isSaving: boolean;
}) {
  // Jos 2026-11-27: una tarea Revisión ya resuelta (Atendido / Finalizada /
  // Rechazado) debe abrirse en modo SOLO LECTURA. Antes el modal permitía
  // volver a aprobar/rechazar los artes aunque la tarea estuviera cerrada.
  const estatusBajo = (tarea.estatus || '').toLowerCase();
  const tareaCerrada = ['atendido', 'rechazado', 'finalizada', 'finalizado', 'cerrada', 'cerrado'].includes(estatusBajo);
  const puedeRevisarEfectivo = puedeRevisar && !tareaCerrada;

  // Jos 2026-12-01 (Fase 4): si la tarea pertenece al modelo multi-carpeta
  // (contenido.esMultiCarpeta o cualquier prueba con carpeta_id), traemos
  // las carpetas para pintar tabs y filtrar artes por carpeta.
  const esMultiCarpeta = useMemo(() => {
    try {
      if (tarea.contenido) {
        const c = JSON.parse(tarea.contenido);
        if (c && c.esMultiCarpeta) return true;
      }
    } catch { /* noop */ }
    return pruebasAll.some(p => p.carpeta_id != null);
  }, [tarea.contenido, pruebasAll]);

  const carpetasQuery = useQuery({
    queryKey: ['pruebas-color', 'carpetas', 'tarea', tarea.id],
    queryFn: () => pruebasColorService.listarCarpetasDeTarea(tarea.id),
    enabled: esMultiCarpeta,
    staleTime: 10 * 1000,
  });
  const carpetas = carpetasQuery.data || [];
  // Jos 2026-12-15: nota que escribió el asesor al reenviar desde Corrección
  // (contenido.notaCorreccion). Diseño debe verla al revisar.
  const notaCorreccion = useMemo((): string | null => {
    try {
      if (!tarea.contenido) return null;
      const c = JSON.parse(tarea.contenido);
      const n = typeof c?.notaCorreccion === 'string' ? c.notaCorreccion.trim() : '';
      return n || null;
    } catch { return null; }
  }, [tarea.contenido]);

  // Tab activo de carpeta. null = "Todas" (ve todos los artes planos).
  const [activeCarpetaId, setActiveCarpetaId] = useState<number | null>(null);
  // Jos 2026-12-15: con UNA sola carpeta se abre directo en ella para que el
  // enlace del cliente se vea sin tener que dar clic en la pestaña.
  useEffect(() => {
    if (esMultiCarpeta && carpetas.length === 1 && activeCarpetaId == null) setActiveCarpetaId(carpetas[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [esMultiCarpeta, carpetas.length]);
  // Filtro visible según la carpeta activa.
  const pruebas = useMemo(() => {
    if (!esMultiCarpeta || activeCarpetaId == null) return pruebasAll;
    return pruebasAll.filter(p => p.carpeta_id === activeCarpetaId);
  }, [pruebasAll, activeCarpetaId, esMultiCarpeta]);
  const carpetaActiva = useMemo(
    () => (activeCarpetaId == null ? null : carpetas.find(c => c.id === activeCarpetaId) || null),
    [carpetas, activeCarpetaId],
  );

  // Jos 2026-12-01 (Fase 4): enlace interno editable in-line por carpeta.
  // Diseño lo pone al revisar y al clickear Guardar se persiste.
  const [enlaceInternoLocal, setEnlaceInternoLocal] = useState<Record<number, string>>({});
  const [guardandoEnlace, setGuardandoEnlace] = useState<number | null>(null);
  const [enlaceError, setEnlaceError] = useState<string | null>(null);
  const enlaceInternoDe = (carpetaId: number): string => {
    if (enlaceInternoLocal[carpetaId] != null) return enlaceInternoLocal[carpetaId];
    const c = carpetas.find(x => x.id === carpetaId);
    return c?.enlace_interno || '';
  };
  const guardarEnlaceInterno = async (carpetaId: number) => {
    try {
      setGuardandoEnlace(carpetaId);
      setEnlaceError(null);
      const valor = enlaceInternoLocal[carpetaId] ?? '';
      const trimmed = valor.trim();
      if (trimmed && !esUrlValido(trimmed)) {
        setEnlaceError('El enlace interno no es un URL válido');
        return;
      }
      await pruebasColorService.actualizarEnlaceInternoCarpeta(carpetaId, trimmed || null);
      carpetasQuery.refetch();
      setEnlaceInternoLocal(prev => {
        const n = { ...prev };
        delete n[carpetaId];
        return n;
      });
    } catch (e) {
      setEnlaceError(e instanceof Error ? e.message : 'Error al guardar enlace interno');
    } finally {
      setGuardandoEnlace(null);
    }
  };
  // Jos 2026-11-27: sub-formulario de "marcado preliminar". El usuario
  // marca cada arte como aprobado/rechazado (con su motivo/reemplazo) en el
  // state local — NO se escribe en BD hasta clickear Finalizar. Así el
  // batch NO queda a medias en la BD (arte aprobado + Seguimiento creada)
  // mientras otros artes siguen pendientes.
  const [resolverForm, setResolverForm] = useState<
    | null
    | {
        modo: 'individual' | 'masivo';
        accion: 'aprobar' | 'rechazar';
        pruebaId?: number;
      }
  >(null);
  const [comentario, setComentario] = useState('');
  const [adjFile, setAdjFile] = useState<File | null>(null);
  const [adjFileUrl, setAdjFileUrl] = useState<string | null>(null);
  const [adjFileUploading, setAdjFileUploading] = useState(false);
  const [adjEnlace, setAdjEnlace] = useState('');
  // Jos 2026-12-29 (Asana 1216760439486661): referencia que NO reemplaza el arte.
  const [refFile, setRefFile] = useState<File | null>(null);
  const [refFileUrl, setRefFileUrl] = useState<string | null>(null);
  const [refFileUploading, setRefFileUploading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Marcas locales: pruebaId → { accion, comentario, archivo_adjunto, enlace_adjunto }.
  // Se envían al back al clickear Finalizar.
  type MarcaLocal = {
    accion: 'aprobar' | 'rechazar';
    comentario?: string;
    archivo_adjunto: string | null;
    enlace_adjunto: string | null;
    archivo_adjunto_nombre?: string;
    referencia_adjunto: string | null;
    referencia_nombre?: string;
  };
  const [marcasLocales, setMarcasLocales] = useState<Map<number, MarcaLocal>>(new Map());
  const [finalizando, setFinalizando] = useState(false);
  const [finalizarError, setFinalizarError] = useState<string | null>(null);

  const resetForm = () => {
    setResolverForm(null);
    setComentario('');
    setAdjFile(null);
    setAdjFileUrl(null);
    setAdjEnlace('');
    setRefFile(null);
    setRefFileUrl(null);
    setFormError(null);
  };

  const deshacerMarca = (pruebaId: number) => {
    setMarcasLocales(prev => {
      const next = new Map(prev);
      next.delete(pruebaId);
      return next;
    });
  };

  // Jos 2026-12-17 (Asana 1216760439486661): Diseño edita un arte pendiente
  // (nombre, formato, enlace, referencia, reemplazar archivo) o agrega artes a
  // la carpeta activa; el arte nuevo entra a esta misma tarea y hay que
  // marcarlo antes de finalizar.
  const queryClientBatch = useQueryClient();
  type EditorArteForm = { pruebaId: number; nombre: string; formato: string; enlace: string; referenciaUrl: string; referenciaNombre: string; archivoUrl: string; archivoNombre: string; subiendo: boolean; guardando: boolean; error: string | null };
  const [editorArte, setEditorArte] = useState<EditorArteForm | null>(null);
  type NuevoArteForm = { carpetaId: number; nombre: string; formato: string; enlace: string; archivoUrl: string; archivoNombre: string; referenciaUrl: string; referenciaNombre: string; subiendo: boolean; guardando: boolean; error: string | null };
  const [nuevoArte, setNuevoArte] = useState<NuevoArteForm | null>(null);
  const refrescarArtes = () => {
    queryClientBatch.invalidateQueries({ queryKey: ['pruebas-color'] });
    if (esMultiCarpeta) carpetasQuery.refetch();
  };
  const abrirEditor = (p: PruebaColor) => {
    resetForm();
    setNuevoArte(null);
    setEditorArte({ pruebaId: p.id, nombre: p.nombre_arte || '', formato: p.formato || '', enlace: p.enlace_externo || '', referenciaUrl: p.referencia || '', referenciaNombre: '', archivoUrl: '', archivoNombre: '', subiendo: false, guardando: false, error: null });
  };
  const subirArchivoEditor = async (file: File, destino: 'archivo' | 'referencia') => {
    setEditorArte(prev => prev ? { ...prev, subiendo: true, error: null } : prev);
    try {
      const r = await uploadsService.uploadFile(file, destino === 'referencia' ? 'pruebas-color/referencias' : 'pruebas-color');
      setEditorArte(prev => prev ? (destino === 'referencia'
        ? { ...prev, referenciaUrl: r.url, referenciaNombre: file.name, subiendo: false }
        : { ...prev, archivoUrl: r.url, archivoNombre: file.name, subiendo: false }) : prev);
    } catch (e) {
      setEditorArte(prev => prev ? { ...prev, subiendo: false, error: e instanceof Error ? e.message : 'Error al subir archivo' } : prev);
    }
  };
  const guardarEditor = async () => {
    if (!editorArte) return;
    const nombre = editorArte.nombre.trim();
    if (!nombre) { setEditorArte({ ...editorArte, error: 'El nombre del arte es requerido' }); return; }
    const enlace = editorArte.enlace.trim();
    if (enlace && !esUrlValido(enlace)) { setEditorArte({ ...editorArte, error: 'El enlace no es un URL válido' }); return; }
    try {
      setEditorArte({ ...editorArte, guardando: true, error: null });
      await pruebasColorService.editarArte(editorArte.pruebaId, {
        nombre_arte: nombre,
        formato: editorArte.formato.trim() || null,
        enlace_externo: enlace || null,
        ...(editorArte.archivoUrl ? { archivo: editorArte.archivoUrl } : {}),
      });
      setEditorArte(null);
      refrescarArtes();
    } catch (e) {
      setEditorArte(prev => prev ? { ...prev, guardando: false, error: e instanceof Error ? e.message : 'Error al guardar' } : prev);
    }
  };
  const abrirNuevoArte = (carpetaId: number) => {
    resetForm();
    setEditorArte(null);
    setNuevoArte({ carpetaId, nombre: '', formato: '', enlace: '', archivoUrl: '', archivoNombre: '', referenciaUrl: '', referenciaNombre: '', subiendo: false, guardando: false, error: null });
  };
  const subirArchivoNuevo = async (file: File, destino: 'archivo' | 'referencia') => {
    setNuevoArte(prev => prev ? { ...prev, subiendo: true, error: null } : prev);
    try {
      const r = await uploadsService.uploadFile(file, destino === 'referencia' ? 'pruebas-color/referencias' : 'pruebas-color');
      setNuevoArte(prev => prev ? (destino === 'referencia'
        ? { ...prev, referenciaUrl: r.url, referenciaNombre: file.name, subiendo: false }
        : { ...prev, archivoUrl: r.url, archivoNombre: file.name, nombre: prev.nombre || sanitizeNombreArte(file.name), subiendo: false }) : prev);
    } catch (e) {
      setNuevoArte(prev => prev ? { ...prev, subiendo: false, error: e instanceof Error ? e.message : 'Error al subir archivo' } : prev);
    }
  };
  const guardarNuevoArte = async () => {
    if (!nuevoArte) return;
    const nombre = nuevoArte.nombre.trim();
    if (!nombre && !nuevoArte.archivoUrl) { setNuevoArte({ ...nuevoArte, error: 'Sube un archivo o escribe el nombre del arte' }); return; }
    const enlace = nuevoArte.enlace.trim();
    if (enlace && !esUrlValido(enlace)) { setNuevoArte({ ...nuevoArte, error: 'El enlace no es un URL válido' }); return; }
    try {
      setNuevoArte({ ...nuevoArte, guardando: true, error: null });
      await pruebasColorService.agregarArteCarpeta(nuevoArte.carpetaId, {
        archivo: nuevoArte.archivoUrl || '',
        nombre_arte: nombre,
        formato: nuevoArte.formato.trim() || null,
        enlace_externo: enlace || null,
      });
      setNuevoArte(null);
      refrescarArtes();
    } catch (e) {
      setNuevoArte(prev => prev ? { ...prev, guardando: false, error: e instanceof Error ? e.message : 'Error al agregar el arte' } : prev);
    }
  };

  // Jos 2026-11-27: solo imagen (JPG/PNG) o video (MP4) como reemplazo.
  const TIPOS_REEMPLAZO_PERMITIDOS = ['image/jpeg', 'image/jpg', 'image/png', 'video/mp4'];
  const EXTENSIONES_PERMITIDAS_LABEL = 'JPG, PNG o MP4';
  const esTipoReemplazoPermitido = (file: File) => {
    const tipo = (file.type || '').toLowerCase();
    if (TIPOS_REEMPLAZO_PERMITIDOS.includes(tipo)) return true;
    // Fallback por extensión (algunos navegadores no setean MIME bien).
    const name = file.name.toLowerCase();
    return name.endsWith('.jpg') || name.endsWith('.jpeg') || name.endsWith('.png') || name.endsWith('.mp4');
  };

  const handleUploadAdjunto = async (file: File) => {
    try {
      // Jos 2026-11-27: restringir a JPG/PNG/MP4 porque este archivo
      // REEMPLAZA al arte original — solo tiene sentido con imagen o video.
      if (!esTipoReemplazoPermitido(file)) {
        setFormError(`Solo se permite ${EXTENSIONES_PERMITIDAS_LABEL} como reemplazo del arte.`);
        return;
      }
      setAdjFileUploading(true);
      setFormError(null);
      const folder = resolverForm?.accion === 'rechazar' ? 'pruebas-color/rechazos' : 'pruebas-color/aprobaciones';
      const res = await uploadsService.uploadFile(file, folder);
      setAdjFile(file);
      setAdjFileUrl(res.url);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Error al subir archivo');
      setAdjFile(null);
      setAdjFileUrl(null);
    } finally {
      setAdjFileUploading(false);
    }
  };
  const handleUploadReferencia = async (file: File) => {
    try {
      setRefFileUploading(true);
      setFormError(null);
      const res = await uploadsService.uploadFile(file, 'pruebas-color/referencias');
      setRefFile(file);
      setRefFileUrl(res.url);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Error al subir la referencia');
      setRefFile(null);
      setRefFileUrl(null);
    } finally {
      setRefFileUploading(false);
    }
  };

  // Jos 2026-11-27: el sub-form se renderiza INLINE debajo del arte
  // seleccionado (acordeón) cuando es individual, o al final para masivo.
  // Esto deja claro qué arte se está resolviendo sin modal flotante.
  const renderSubForm = (contexto: 'individual' | 'masivo') => {
    if (!resolverForm || resolverForm.modo !== contexto) return null;
    const esMasivo = contexto === 'masivo';
    const pruebaObjetivo = !esMasivo ? pruebas.find(p => p.id === resolverForm.pruebaId) : null;
    return (
      <div className={`rounded-lg border p-3 space-y-2 ${resolverForm.accion === 'aprobar' ? (isDark ? 'bg-emerald-500/5 border-emerald-500/40' : 'bg-emerald-50 border-emerald-300') : (isDark ? 'bg-red-500/5 border-red-500/40' : 'bg-red-50 border-red-300')}`}>
        <div className={`text-xs font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>
          {esMasivo
            ? `${resolverForm.accion === 'aprobar' ? 'Aprobar' : 'Rechazar'} todos los pendientes (${pruebasPendientes.length})`
            : `${resolverForm.accion === 'aprobar' ? 'Aprobar' : 'Rechazar'}: ${pruebaObjetivo?.nombre_arte || `Arte #${pruebaObjetivo?.id || ''}`}`}
        </div>
        <div>
          <label className={`text-[11px] font-medium mb-1 block ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>
            Motivo {resolverForm.accion === 'rechazar' ? '*' : '(opcional)'}
          </label>
          <textarea
            value={comentario}
            onChange={(e) => setComentario(e.target.value)}
            rows={3}
            placeholder={resolverForm.accion === 'rechazar' ? 'Describe el motivo del rechazo' : 'Comentario opcional'}
            className={`w-full text-xs p-2 rounded border resize-y ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 placeholder:text-zinc-500' : 'bg-white border-gray-300 text-gray-900 placeholder:text-gray-400'}`}
          />
        </div>
        {/* Jos 2026-11-27: en masivo NO mostrar reemplazo ni enlace — son N artes
            distintos, un solo archivo/link no aplica a todos. Solo motivo. */}
        {!esMasivo && (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={`text-[11px] font-medium mb-1 block ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>
                {/* Jos 2026-11-27: "reemplazar" (no "adjuntar") — el archivo que
                    subas SUSTITUYE al arte original en biblioteca. */}
                Reemplazar arte ({EXTENSIONES_PERMITIDAS_LABEL}, opcional)
              </label>
              <input
                type="file"
                accept="image/jpeg,image/png,video/mp4,.jpg,.jpeg,.png,.mp4"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  if (f) handleUploadAdjunto(f);
                }}
                disabled={adjFileUploading}
                className={`block w-full text-[11px] ${isDark ? 'text-zinc-300' : 'text-gray-700'} file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-[11px] file:font-medium ${isDark ? 'file:bg-zinc-700 file:text-zinc-100' : 'file:bg-gray-200 file:text-gray-800'}`}
              />
              {adjFileUploading && <Loader2 className="h-3 w-3 animate-spin mt-1" />}
              {adjFile && !adjFileUploading && <div className={`text-[10px] mt-0.5 truncate ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>{adjFile.name}</div>}
            </div>
            <div>
              <label className={`text-[11px] font-medium mb-1 block ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>Enlace</label>
              <input
                type="url"
                value={adjEnlace}
                onChange={(e) => setAdjEnlace(e.target.value)}
                placeholder="https://..."
                className={`w-full text-xs p-1.5 rounded border ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 placeholder:text-zinc-500' : 'bg-white border-gray-300 text-gray-900 placeholder:text-gray-400'}`}
              />
            </div>
          </div>
        )}
        {!esMasivo && (
          <div>
            <label className={`text-[11px] font-medium mb-1 block ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>
              Adjuntar referencia (opcional, no reemplaza el arte)
            </label>
            <input
              type="file"
              onChange={(e) => {
                const f = e.target.files?.[0] || null;
                if (f) handleUploadReferencia(f);
                e.target.value = '';
              }}
              disabled={refFileUploading}
              className={`block w-full text-[11px] ${isDark ? 'text-zinc-300' : 'text-gray-700'} file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-[11px] file:font-medium ${isDark ? 'file:bg-zinc-700 file:text-zinc-100' : 'file:bg-gray-200 file:text-gray-800'}`}
            />
            {refFileUploading && <Loader2 className="h-3 w-3 animate-spin mt-1" />}
            {refFile && !refFileUploading && <div className={`text-[10px] mt-0.5 truncate ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>{refFile.name}</div>}
          </div>
        )}
        {formError && (
          <div className={`text-[11px] px-2 py-1 rounded ${isDark ? 'bg-red-500/15 text-red-200 border border-red-500/30' : 'bg-red-50 text-red-700 border border-red-200'}`}>
            {formError}
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            onClick={resetForm}
            disabled={isSaving}
            className={`text-xs font-medium px-3 py-1.5 rounded border ${isDark ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-gray-300 text-gray-700 hover:bg-gray-100'}`}
          >
            Cancelar
          </button>
          <button
            onClick={confirmarResolucion}
            disabled={isSaving || adjFileUploading || refFileUploading}
            className={`inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded border transition-colors ${resolverForm.accion === 'aprobar' ? (isDark ? 'border-emerald-500/60 text-emerald-100 bg-emerald-500/20 hover:bg-emerald-500/30' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100') : (isDark ? 'border-red-500/60 text-red-100 bg-red-500/20 hover:bg-red-500/30' : 'border-red-400 text-red-800 bg-red-50 hover:bg-red-100')} disabled:opacity-50`}
          >
            {isSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : resolverForm.accion === 'aprobar' ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
            Confirmar {resolverForm.accion === 'aprobar' ? 'aprobación' : 'rechazo'}
          </button>
        </div>
      </div>
    );
  };

  const pruebasPendientes = useMemo(
    () => pruebas.filter(p => p.estatus === 'revision_artes' || p.estatus === 'solicitada'),
    [pruebas],
  );
  const pruebasAprobadas = useMemo(() => pruebas.filter(p => p.estatus === 'arte_aprobado' || p.estatus === 'aprobada'), [pruebas]);
  const pruebasRechazadas = useMemo(() => pruebas.filter(p => p.estatus === 'rechazada'), [pruebas]);
  // Jos 2026-12-29 (tickets Diseño 674/675): "Finalizar revisión" exige que
  // estén marcados TODOS los artes pendientes de la tarea, no solo los de la
  // carpeta activa. Antes, parado en una carpeta, se podía finalizar con artes
  // de otra carpeta sin resolver y la revisión quedaba a medias.
  const pendientesTotales = useMemo(
    () => pruebasAll.filter(p => p.estatus === 'revision_artes' || p.estatus === 'solicitada'),
    [pruebasAll],
  );
  // Jos 2026-12-03: en el tab "Todas" de una revisión con varias carpetas
  // (artículos) NO se puede aprobar/rechazar en masa — el masivo solo aplica
  // dentro de una misma carpeta. `pruebasPendientes` ya se calcula sobre los
  // artes del tab activo, así que dentro de una carpeta queda acotado solo.
  const masivoBloqueadoPorCarpetas = esMultiCarpeta && activeCarpetaId == null && carpetas.length > 1;

  // Jos 2026-11-27: confirmar en el sub-form ahora solo MARCA LOCALMENTE.
  // Nada se escribe en BD aqui — la escritura ocurre al Finalizar.
  const confirmarResolucion = () => {
    if (!resolverForm) return;
    const comentarioTrim = comentario.trim();
    if (resolverForm.accion === 'rechazar' && !comentarioTrim) {
      setFormError('El motivo del rechazo es obligatorio');
      return;
    }
    const enlaceTrim = adjEnlace.trim();
    if (enlaceTrim && !esUrlValido(enlaceTrim)) {
      setFormError('El enlace no es un URL válido');
      return;
    }
    const marca: MarcaLocal = {
      accion: resolverForm.accion,
      comentario: comentarioTrim || undefined,
      archivo_adjunto: adjFileUrl || null,
      enlace_adjunto: enlaceTrim || null,
      archivo_adjunto_nombre: adjFile?.name,
      referencia_adjunto: refFileUrl || null,
      referencia_nombre: refFile?.name,
    };
    setMarcasLocales(prev => {
      const next = new Map(prev);
      if (resolverForm.modo === 'individual' && resolverForm.pruebaId) {
        next.set(resolverForm.pruebaId, marca);
      } else if (resolverForm.modo === 'masivo') {
        // Masivo: marca todos los pendientes con la misma accion/motivo.
        for (const p of pruebasPendientes) {
          next.set(p.id, marca);
        }
      }
      return next;
    });
    resetForm();
  };

  // Jos 2026-11-27: Finalizar envía todas las marcas al back SECUENCIAL.
  // El back (con `diferirHooks=true`) solo dispara los side-effects al
  // resolver la ultima — asi los artes aprobados NO aparecen en biblioteca
  // ni se crea Seguimiento hasta que la revisión queda cerrada.
  const finalizarRevision = async () => {
    if (finalizando) return;
    setFinalizarError(null);
    // Validar que TODAS las pruebas pendientes de la tarea tienen marca (todas
    // las carpetas, no solo la activa).
    const faltantes = pendientesTotales.filter(p => !marcasLocales.has(p.id));
    if (faltantes.length > 0) {
      const enOtras = faltantes.filter(p => !pruebas.some(v => v.id === p.id)).length;
      setFinalizarError(`Falta marcar ${faltantes.length} arte(s) antes de finalizar${enOtras > 0 ? ` (${enOtras} en otras carpetas)` : ''}.`);
      return;
    }
    // Jos 2026-12-30 (tickets Diseño): cada arte se guarda completo o no se
    // guarda (todo o nada en el back). Si uno falla se dice cuál y cuántos sí
    // quedaron; las marcas se conservan y reintentar es seguro (lo que ya se
    // guardó no se duplica).
    const total = marcasLocales.size;
    let guardados = 0;
    let actual: { pruebaId: number } | null = null;
    try {
      setFinalizando(true);
      for (const [pruebaId, marca] of marcasLocales.entries()) {
        actual = { pruebaId };
        await onResolverArte(pruebaId, marca.accion, {
          comentario: marca.comentario,
          archivo_adjunto: marca.archivo_adjunto,
          enlace_adjunto: marca.enlace_adjunto,
          referencia_adjunto: marca.referencia_adjunto,
        });
        guardados += 1;
      }
      // Al terminar, el modal se cierra desde fuera (el refetch invalida
      // la query y el parent detecta que la tarea ya no es batch pendiente).
      setMarcasLocales(new Map());
      onClose();
    } catch (e) {
      const fallo = actual ? pruebasAll.find(p => p.id === actual!.pruebaId) : null;
      const nombreFallo = fallo?.nombre_arte || (actual ? `Arte #${actual.pruebaId}` : 'un arte');
      const detalle = e instanceof Error ? e.message : 'Error al finalizar la revisión';
      setFinalizarError(`Se guardaron ${guardados} de ${total} artes. No se pudo guardar "${nombreFallo}": ${detalle}. Ese arte no cambió; vuelve a dar Finalizar para terminar (lo que ya se guardó no se duplica).`);
      refrescarArtes();
    } finally {
      setFinalizando(false);
    }
  };

  const estatusStyle = (estatus: string): string => {
    if (estatus === 'arte_aprobado' || estatus === 'aprobada')
      return isDark ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40' : 'bg-emerald-50 text-emerald-800 border-emerald-300';
    if (estatus === 'rechazada')
      return isDark ? 'bg-red-500/15 text-red-200 border-red-500/40' : 'bg-red-50 text-red-800 border-red-300';
    return isDark ? 'bg-amber-500/15 text-amber-200 border-amber-500/40' : 'bg-amber-50 text-amber-800 border-amber-300';
  };
  const estatusLabel = (estatus: string): string => {
    if (estatus === 'arte_aprobado') return 'Aprobado';
    if (estatus === 'aprobada') return 'Aprobado';
    if (estatus === 'rechazada') return 'Rechazado';
    if (estatus === 'solicitada' || estatus === 'revision_artes') return 'Pendiente';
    return estatus;
  };

  // Jos 2026-12-17 (Asana 1216760439486661): editor inline de un arte y
  // formulario para agregar un arte a la carpeta activa.
  const inputEdCls = `w-full text-xs p-1.5 rounded border ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 placeholder:text-zinc-500' : 'bg-white border-gray-300 text-gray-900 placeholder:text-gray-400'}`;
  const labelEdCls = `text-[11px] font-medium mb-1 block ${isDark ? 'text-zinc-400' : 'text-gray-600'}`;
  const fileBtnCls = `inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border cursor-pointer ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-200 hover:bg-zinc-700' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`;
  const renderEditorArte = () => {
    if (!editorArte) return null;
    return (
      <div className={`rounded-lg border p-3 space-y-2 ${isDark ? 'bg-sky-500/5 border-sky-500/40' : 'bg-sky-50 border-sky-300'}`}>
        <div className={`text-xs font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>Editar arte</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className={labelEdCls}>Nombre del arte *</label>
            <input className={inputEdCls} value={editorArte.nombre} onChange={e => setEditorArte(prev => prev ? { ...prev, nombre: e.target.value } : prev)} />
          </div>
          <div>
            <label className={labelEdCls}>Formato (opcional)</label>
            <input className={inputEdCls} value={editorArte.formato} onChange={e => setEditorArte(prev => prev ? { ...prev, formato: e.target.value } : prev)} placeholder="Ej. Parabús + Columna" />
          </div>
          <div>
            <label className={labelEdCls}>Enlace (opcional)</label>
            <input type="url" className={inputEdCls} value={editorArte.enlace} onChange={e => setEditorArte(prev => prev ? { ...prev, enlace: e.target.value } : prev)} placeholder="https://..." />
          </div>
          <div>
            <label className={labelEdCls}>Reemplazar archivo del arte (opcional)</label>
            <label className={fileBtnCls}>
              <Upload className="h-3 w-3" /> {editorArte.archivoNombre || 'Subir archivo'}
              <input type="file" className="hidden" disabled={editorArte.subiendo} onChange={e => { const f = e.target.files?.[0]; if (f) subirArchivoEditor(f, 'archivo'); e.target.value = ''; }} />
            </label>
          </div>
        </div>
        {editorArte.subiendo && (
          <div className={`text-[11px] inline-flex items-center gap-1 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}><Loader2 className="h-3 w-3 animate-spin" /> Subiendo archivo...</div>
        )}
        {editorArte.error && (
          <div className={`text-[11px] px-2 py-1 rounded ${isDark ? 'bg-red-500/15 text-red-200 border border-red-500/30' : 'bg-red-50 text-red-700 border border-red-200'}`}>{editorArte.error}</div>
        )}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" onClick={() => setEditorArte(null)} disabled={editorArte.guardando} className={`text-xs font-medium px-3 py-1.5 rounded border ${isDark ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-gray-300 text-gray-700 hover:bg-gray-100'}`}>Cancelar</button>
          <button type="button" onClick={guardarEditor} disabled={editorArte.guardando || editorArte.subiendo} className={`inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded border ${isDark ? 'border-sky-500/60 text-sky-100 bg-sky-500/20 hover:bg-sky-500/30' : 'border-sky-400 text-sky-800 bg-sky-50 hover:bg-sky-100'} disabled:opacity-50`}>
            {editorArte.guardando ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />} Guardar cambios
          </button>
        </div>
      </div>
    );
  };
  const renderAgregarArte = () => {
    if (!puedeRevisarEfectivo || !esMultiCarpeta) return null;
    const carpetaDestino = carpetaActiva || (carpetas.length === 1 ? carpetas[0] : null);
    if (!carpetaDestino) {
      return carpetas.length > 1 ? (
        <div className={`text-[11px] ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>Para agregar un arte entra a la carpeta (artículo) correspondiente.</div>
      ) : null;
    }
    if (!nuevoArte || nuevoArte.carpetaId !== carpetaDestino.id) {
      return (
        <button
          type="button"
          onClick={() => abrirNuevoArte(carpetaDestino.id)}
          disabled={finalizando}
          className={`w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-dashed transition-colors ${isDark ? 'border-zinc-700 text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200' : 'border-gray-300 text-gray-500 hover:bg-gray-50 hover:text-gray-700'}`}
        >
          <Plus className="h-3 w-3" /> Agregar arte a {carpetaDestino.nombre_articulo}
        </button>
      );
    }
    return (
      <div className={`rounded-lg border p-3 space-y-2 ${isDark ? 'bg-fuchsia-500/5 border-fuchsia-500/40' : 'bg-fuchsia-50 border-fuchsia-300'}`}>
        <div className={`text-xs font-semibold ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>Nuevo arte en {carpetaDestino.nombre_articulo}</div>
        <p className={`text-[10px] ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>Queda pendiente dentro de esta misma revisión: hay que aprobarlo o rechazarlo antes de finalizar.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className={labelEdCls}>Archivo del arte</label>
            <label className={fileBtnCls}>
              <Upload className="h-3 w-3" /> {nuevoArte.archivoNombre || 'Subir archivo'}
              <input type="file" className="hidden" disabled={nuevoArte.subiendo} onChange={e => { const f = e.target.files?.[0]; if (f) subirArchivoNuevo(f, 'archivo'); e.target.value = ''; }} />
            </label>
          </div>
          <div>
            <label className={labelEdCls}>Nombre del arte {nuevoArte.archivoUrl ? '' : '*'}</label>
            <input className={inputEdCls} value={nuevoArte.nombre} onChange={e => setNuevoArte(prev => prev ? { ...prev, nombre: e.target.value } : prev)} placeholder="Ej. Arte v2 - versión CMYK" />
          </div>
          <div>
            <label className={labelEdCls}>Formato (opcional)</label>
            <input className={inputEdCls} value={nuevoArte.formato} onChange={e => setNuevoArte(prev => prev ? { ...prev, formato: e.target.value } : prev)} placeholder="Ej. Parabús + Columna" />
          </div>
          <div>
            <label className={labelEdCls}>Enlace (opcional)</label>
            <input type="url" className={inputEdCls} value={nuevoArte.enlace} onChange={e => setNuevoArte(prev => prev ? { ...prev, enlace: e.target.value } : prev)} placeholder="https://..." />
          </div>
        </div>
        {nuevoArte.subiendo && (
          <div className={`text-[11px] inline-flex items-center gap-1 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}><Loader2 className="h-3 w-3 animate-spin" /> Subiendo archivo...</div>
        )}
        {nuevoArte.error && (
          <div className={`text-[11px] px-2 py-1 rounded ${isDark ? 'bg-red-500/15 text-red-200 border border-red-500/30' : 'bg-red-50 text-red-700 border border-red-200'}`}>{nuevoArte.error}</div>
        )}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" onClick={() => setNuevoArte(null)} disabled={nuevoArte.guardando} className={`text-xs font-medium px-3 py-1.5 rounded border ${isDark ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-gray-300 text-gray-700 hover:bg-gray-100'}`}>Cancelar</button>
          <button type="button" onClick={guardarNuevoArte} disabled={nuevoArte.guardando || nuevoArte.subiendo} className={`inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded border ${isDark ? 'border-fuchsia-500/60 text-fuchsia-100 bg-fuchsia-500/20 hover:bg-fuchsia-500/30' : 'border-fuchsia-400 text-fuchsia-800 bg-fuchsia-50 hover:bg-fuchsia-100'} disabled:opacity-50`}>
            {nuevoArte.guardando ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />} Agregar arte
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-3xl rounded-xl border shadow-2xl flex flex-col max-h-[92dvh] max-lg:landscape:h-[100dvh] max-lg:landscape:max-h-[100dvh] max-lg:landscape:rounded-none max-lg:landscape:mx-0 ${isDark ? 'bg-zinc-900 border-zinc-700 text-zinc-100' : 'bg-white border-gray-200 text-gray-900'}`}
      >
        {/* Header */}
        <div className={`shrink-0 px-5 py-3 flex items-start justify-between gap-3 border-b ${isDark ? 'border-zinc-800' : 'border-gray-200'}`}>
          <div className="flex-1 min-w-0">
            <div className={`text-[10px] uppercase tracking-wide font-semibold ${isDark ? 'text-fuchsia-300' : 'text-fuchsia-700'}`}>
              Atender revisión — varios artes
            </div>
            <div className="text-base font-semibold mt-0.5">
              Revisión de {pruebas.length} artes
            </div>
            <div className={`text-[11px] mt-0.5 ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
              Tarea #{tarea.id} · {tarea.estatus || 'Sin estado'}
            </div>
          </div>
          <button
            onClick={onClose}
            className={`shrink-0 p-1 rounded transition-colors ${isDark ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-100'}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Jos 2026-11-27: banner cuando la tarea ya está cerrada —
              se abre en modo solo lectura para consulta, sin acciones. */}
          {tareaCerrada && (
            <div className={`rounded-lg border px-3 py-2 text-xs ${isDark ? 'bg-zinc-800/60 border-zinc-700 text-zinc-300' : 'bg-gray-50 border-gray-200 text-gray-700'}`}>
              Esta tarea ya está <span className="font-semibold">{tarea.estatus}</span>. Modo solo lectura — las resoluciones de los artes ya fueron aplicadas en su momento; cualquier cambio posterior se maneja en la tarea nueva (Corrección o Seguimiento) que apareció al cerrarla.
            </div>
          )}
          {notaCorreccion && (
            <div className={`rounded-lg border px-3 py-2 text-xs ${isDark ? 'bg-amber-500/10 border-amber-500/40 text-amber-100' : 'bg-amber-50 border-amber-300 text-amber-900'}`}>
              <div className={`text-[10px] uppercase tracking-wide font-semibold mb-0.5 ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>Nota de la corrección</div>
              <div className="whitespace-pre-wrap">{notaCorreccion}</div>
            </div>
          )}
          {cara && !esMultiCarpeta && (
            <div className={`rounded-lg border px-3 py-2 flex items-center gap-2 flex-wrap text-xs ${isDark ? 'bg-fuchsia-500/5 border-fuchsia-500/30' : 'bg-fuchsia-50/60 border-fuchsia-200'}`}>
              <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${isDark ? 'bg-fuchsia-500/20 text-fuchsia-200' : 'bg-fuchsia-100 text-fuchsia-700'}`}>
                #{cara.id}
              </span>
              {cara.articulo && <span>{cara.articulo}</span>}
              {cara.formato && <span className={isDark ? 'text-zinc-400' : 'text-gray-500'}>· {cara.formato}</span>}
              {(cara.plaza || cara.ciudad) && <span className={isDark ? 'text-zinc-400' : 'text-gray-500'}>· {cara.plaza || cara.ciudad}</span>}
            </div>
          )}

          {/* Jos 2026-12-01 (Fase 4): tabs/chips de carpeta cuando la tarea
              agrupa artes de varios artículos. Click en una carpeta filtra
              los artes visibles y muestra enlace cliente/interno del grupo. */}
          {esMultiCarpeta && carpetas.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className={`text-[11px] font-medium ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>
                  Carpetas (artículos) en esta revisión:
                </div>
                {/* Jos 2026-12-01 (Fase 7): bajar TODAS las carpetas con sus artes en un solo ZIP, cada una en su subcarpeta. */}
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await pruebasColorService.descargarArtesDeTodasCarpetas(
                        carpetas.map(c => ({
                          nombre_articulo: c.nombre_articulo,
                          pruebas: c.pruebas.map(p => ({ id: p.id, archivo: p.archivo, nombre_arte: p.nombre_arte, version: p.version })),
                        })),
                        `revision_tarea_${tarea.id}`,
                      );
                    } catch (e) {
                      setEnlaceError(e instanceof Error ? e.message : 'Error al descargar ZIP');
                    }
                  }}
                  className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-200 hover:bg-zinc-700' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                  title="Descargar ZIP con TODAS las carpetas y sus artes (subcarpeta por artículo)"
                >
                  <Download className="h-3 w-3" /> Descargar todas
                </button>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setActiveCarpetaId(null)}
                  className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                    activeCarpetaId == null
                      ? (isDark ? 'bg-fuchsia-500/20 border-fuchsia-500/60 text-fuchsia-100' : 'bg-fuchsia-100 border-fuchsia-400 text-fuchsia-900')
                      : (isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:bg-zinc-700' : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50')
                  }`}
                >
                  Todas ({pruebasAll.length})
                </button>
                {carpetas.map(c => {
                  const n = pruebasAll.filter(p => p.carpeta_id === c.id).length;
                  const active = activeCarpetaId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setActiveCarpetaId(c.id)}
                      className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
                        active
                          ? (isDark ? 'bg-fuchsia-500/20 border-fuchsia-500/60 text-fuchsia-100' : 'bg-fuchsia-100 border-fuchsia-400 text-fuchsia-900')
                          : (isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-300 hover:bg-zinc-700' : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50')
                      }`}
                    >
                      {c.nombre_articulo} ({n})
                    </button>
                  );
                })}
              </div>
              {/* Jos 2026-12-15: en "Todas" también se ven los enlaces del
                  cliente de cada artículo, sin entrar a cada pestaña. */}
              {activeCarpetaId == null && carpetas.length > 1 && (
                <div className={`rounded-lg border p-3 space-y-1 text-[11px] ${isDark ? 'bg-fuchsia-500/5 border-fuchsia-500/30' : 'bg-fuchsia-50/60 border-fuchsia-200'}`}>
                  <div className={`text-[10px] uppercase tracking-wide font-semibold ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>Enlaces del cliente</div>
                  {carpetas.map(c => (
                    <div key={c.id} className="flex items-center gap-2 flex-wrap">
                      <span className={`font-semibold ${isDark ? 'text-fuchsia-100' : 'text-fuchsia-900'}`}>{c.nombre_articulo}:</span>
                      {c.enlace_cliente ? (
                        <a href={c.enlace_cliente} target="_blank" rel="noreferrer" className={`underline truncate max-w-[420px] ${isDark ? 'text-cyan-300' : 'text-cyan-700'}`} title={c.enlace_cliente}>{c.enlace_cliente}</a>
                      ) : (
                        <span className={`italic ${isDark ? 'text-zinc-500' : 'text-gray-400'}`}>(sin enlace del cliente)</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {/* Enlace cliente + enlace interno de la carpeta activa */}
              {carpetaActiva && (
                <div className={`rounded-lg border p-3 space-y-2 ${isDark ? 'bg-fuchsia-500/5 border-fuchsia-500/30' : 'bg-fuchsia-50/60 border-fuchsia-200'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className={`text-[11px] font-semibold ${isDark ? 'text-fuchsia-100' : 'text-fuchsia-900'}`}>
                      {carpetaActiva.nombre_articulo}
                    </div>
                    {/* Jos 2026-12-01 (Fase 7): bajar los artes de ESTA carpeta en ZIP. */}
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await pruebasColorService.descargarArtesDeCarpeta(
                            carpetaActiva.nombre_articulo,
                            carpetaActiva.pruebas.map(p => ({ id: p.id, archivo: p.archivo, nombre_arte: p.nombre_arte, version: p.version })),
                          );
                        } catch (e) {
                          setEnlaceError(e instanceof Error ? e.message : 'Error al descargar ZIP');
                        }
                      }}
                      className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border shrink-0 ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-200 hover:bg-zinc-700' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                      title="Descargar ZIP con los artes de esta carpeta"
                    >
                      <Download className="h-3 w-3" /> Descargar carpeta
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    <div>
                      <label className={`text-[10px] uppercase tracking-wide font-semibold ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>
                        Enlace cliente
                      </label>
                      {carpetaActiva.enlace_cliente ? (
                        <a
                          href={carpetaActiva.enlace_cliente}
                          target="_blank"
                          rel="noreferrer"
                          className={`block text-xs truncate underline ${isDark ? 'text-fuchsia-300 hover:text-fuchsia-100' : 'text-fuchsia-700 hover:text-fuchsia-900'}`}
                          title={carpetaActiva.enlace_cliente}
                        >
                          {carpetaActiva.enlace_cliente}
                        </a>
                      ) : (
                        <span className={`text-[11px] italic ${isDark ? 'text-zinc-500' : 'text-gray-400'}`}>
                          (sin enlace del cliente)
                        </span>
                      )}
                    </div>
                    <div>
                      <label className={`text-[10px] uppercase tracking-wide font-semibold ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>
                        Enlace interno (Diseño)
                      </label>
                      {puedeRevisarEfectivo ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="url"
                            className={`flex-1 rounded border px-2 py-1 text-xs ${isDark ? 'bg-zinc-800 border-zinc-700 text-zinc-100 placeholder:text-zinc-500' : 'bg-white border-gray-300 text-gray-900 placeholder:text-gray-400'}`}
                            value={enlaceInternoDe(carpetaActiva.id)}
                            onChange={(e) => setEnlaceInternoLocal(prev => ({ ...prev, [carpetaActiva.id]: e.target.value }))}
                            placeholder="Link que Diseño entrega a Impresión/Recepción"
                          />
                          <button
                            type="button"
                            onClick={() => guardarEnlaceInterno(carpetaActiva.id)}
                            disabled={guardandoEnlace === carpetaActiva.id || enlaceInternoLocal[carpetaActiva.id] == null}
                            className={`text-[11px] font-medium px-2 py-1 rounded border ${isDark ? 'bg-fuchsia-500/20 border-fuchsia-500/50 text-fuchsia-100 hover:bg-fuchsia-500/30' : 'bg-fuchsia-50 border-fuchsia-300 text-fuchsia-800 hover:bg-fuchsia-100'} disabled:opacity-50`}
                          >
                            {guardandoEnlace === carpetaActiva.id ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Guardar'}
                          </button>
                        </div>
                      ) : carpetaActiva.enlace_interno ? (
                        <a
                          href={carpetaActiva.enlace_interno}
                          target="_blank"
                          rel="noreferrer"
                          className={`block text-xs truncate underline ${isDark ? 'text-fuchsia-300 hover:text-fuchsia-100' : 'text-fuchsia-700 hover:text-fuchsia-900'}`}
                          title={carpetaActiva.enlace_interno}
                        >
                          {carpetaActiva.enlace_interno}
                        </a>
                      ) : (
                        <span className={`text-[11px] italic ${isDark ? 'text-zinc-500' : 'text-gray-400'}`}>
                          (sin enlace interno)
                        </span>
                      )}
                      {enlaceError && (
                        <div className={`text-[11px] mt-1 flex items-center gap-1 ${isDark ? 'text-red-300' : 'text-red-600'}`}>
                          <AlertCircle className="h-3 w-3" /> {enlaceError}
                        </div>
                      )}
                      <p className={`text-[10px] mt-1 ${isDark ? 'text-zinc-500' : 'text-gray-500'}`}>
                        Es el único enlace que verán Impresión y Recepción. El del cliente no se propaga.
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Contadores — pendientes efectivos = sin marca local */}
          {(() => {
            const marcadosAprobar = pruebas.filter(p => marcasLocales.get(p.id)?.accion === 'aprobar').length;
            const marcadosRechazar = pruebas.filter(p => marcasLocales.get(p.id)?.accion === 'rechazar').length;
            const pendientesSinMarca = pruebasPendientes.filter(p => !marcasLocales.has(p.id)).length;
            return (
              <div className={`flex items-center gap-2 text-[11px] flex-wrap`}>
                <span className={`px-2 py-0.5 rounded-full border font-medium ${isDark ? 'bg-amber-500/15 text-amber-200 border-amber-500/40' : 'bg-amber-50 text-amber-800 border-amber-300'}`}>
                  {pendientesSinMarca} sin marcar
                </span>
                <span className={`px-2 py-0.5 rounded-full border font-medium ${isDark ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40' : 'bg-emerald-50 text-emerald-800 border-emerald-300'}`}>
                  {marcadosAprobar + pruebasAprobadas.length} para aprobar
                </span>
                <span className={`px-2 py-0.5 rounded-full border font-medium ${isDark ? 'bg-red-500/15 text-red-200 border-red-500/40' : 'bg-red-50 text-red-800 border-red-300'}`}>
                  {marcadosRechazar + pruebasRechazadas.length} para rechazar
                </span>
              </div>
            );
          })()}

          {/* Jos 2026-12-03: con varias carpetas, el masivo solo dentro de cada una. */}
          {puedeRevisarEfectivo && masivoBloqueadoPorCarpetas && pruebasPendientes.filter(p => !marcasLocales.has(p.id)).length > 0 && (
            <div className={`flex items-start gap-2 p-3 rounded-lg border text-xs ${isDark ? 'bg-amber-500/10 border-amber-500/40 text-amber-100' : 'bg-amber-50 border-amber-300 text-amber-900'}`}>
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Las acciones masivas no están disponibles en <span className="font-semibold">Todas</span> porque esta revisión tiene {carpetas.length} artículos.
                Entra a una carpeta (artículo) para marcar todos sus artes de una vez, o marca cada arte individualmente.
              </span>
            </div>
          )}

          {/* Botones masivos — también son marcas preliminares */}
          {puedeRevisarEfectivo && !masivoBloqueadoPorCarpetas && pruebasPendientes.filter(p => !marcasLocales.has(p.id)).length > 0 && (
            <div className={`flex items-center gap-2 flex-wrap p-3 rounded-lg border ${isDark ? 'bg-zinc-800/60 border-zinc-700' : 'bg-gray-50 border-gray-200'}`}>
              <span className={`text-xs font-medium ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>Acciones masivas:</span>
              <button
                onClick={() => setResolverForm({ modo: 'masivo', accion: 'aprobar' })}
                disabled={finalizando}
                className={`inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded border transition-colors ${isDark ? 'border-emerald-500/60 text-emerald-100 bg-emerald-500/20 hover:bg-emerald-500/30' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'} disabled:opacity-50`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> Marcar todos para aprobar ({pruebasPendientes.length})
              </button>
              <button
                onClick={() => setResolverForm({ modo: 'masivo', accion: 'rechazar' })}
                disabled={finalizando}
                className={`inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded border transition-colors ${isDark ? 'border-red-500/60 text-red-100 bg-red-500/20 hover:bg-red-500/30' : 'border-red-400 text-red-800 bg-red-50 hover:bg-red-100'} disabled:opacity-50`}
              >
                <XCircle className="h-3.5 w-3.5" /> Marcar todos para rechazar ({pruebasPendientes.length})
              </button>
            </div>
          )}

          {/* Lista de artes */}
          {isLoadingPruebas ? (
            <div className={`flex items-center justify-center py-8 text-sm ${isDark ? 'text-zinc-400' : 'text-gray-500'}`}>
              <Loader2 className="h-4 w-4 animate-spin mr-2" /> Cargando artes...
            </div>
          ) : pruebas.length === 0 ? (
            <div className={`text-sm text-center py-8 ${isDark ? 'text-zinc-500' : 'text-gray-400'}`}>
              No se encontraron artes para esta revisión.
            </div>
          ) : (
            <div className="space-y-2">
              {pruebas.map((p) => {
                const esPendienteBD = p.estatus === 'revision_artes' || p.estatus === 'solicitada';
                const marcaLocal = marcasLocales.get(p.id);
                const estatusMostrado = marcaLocal
                  ? (marcaLocal.accion === 'aprobar' ? 'arte_aprobado' : 'rechazada')
                  : p.estatus;
                const etiquetaMarca = marcaLocal
                  ? (marcaLocal.accion === 'aprobar' ? 'Marcado para aprobar' : 'Marcado para rechazar')
                  : estatusLabel(p.estatus);
                const esPendienteEfectivo = esPendienteBD && !marcaLocal;
                // Jos 2026-11-27: resaltar la card del arte que se está
                // resolviendo + renderizar el sub-form inline debajo.
                const seleccionada = resolverForm?.modo === 'individual' && resolverForm.pruebaId === p.id;
                const bordeResaltado = seleccionada
                  ? (resolverForm?.accion === 'aprobar'
                      ? (isDark ? 'border-emerald-500/60 ring-1 ring-emerald-500/40' : 'border-emerald-400 ring-1 ring-emerald-300')
                      : (isDark ? 'border-red-500/60 ring-1 ring-red-500/40' : 'border-red-400 ring-1 ring-red-300'))
                  : marcaLocal
                    ? (marcaLocal.accion === 'aprobar'
                        ? (isDark ? 'border-emerald-500/40' : 'border-emerald-300')
                        : (isDark ? 'border-red-500/40' : 'border-red-300'))
                    : (isDark ? 'border-zinc-700' : 'border-gray-200');
                return (
                  <div key={p.id}>
                    <div
                      className={`rounded-lg border p-3 ${isDark ? 'bg-zinc-800/60' : 'bg-white'} ${bordeResaltado} transition-colors`}
                    >
                      <div className="flex items-start gap-3">
                        {/* Jos 2026-11-27: si la marca local trae un archivo
                            de reemplazo, el thumbnail ya muestra el NUEVO
                            arte (el que va a quedar al finalizar) + badge
                            visible "REEMPLAZADO" + link al original. Antes
                            solo salía un texto chiquito en cursiva y no se
                            notaba que el adjunto se había cargado. */}
                        {(() => {
                          const archivoReemplazo = marcaLocal?.archivo_adjunto || null;
                          const archivoMostrado = archivoReemplazo || p.archivo;
                          if (!archivoMostrado) {
                            return (
                              <div className={`w-16 h-16 rounded flex items-center justify-center shrink-0 ${isDark ? 'bg-zinc-800 border border-zinc-700' : 'bg-gray-100 border border-gray-200'}`}>
                                <FileImage className={`h-5 w-5 ${isDark ? 'text-zinc-600' : 'text-gray-400'}`} />
                              </div>
                            );
                          }
                          return (
                            <div className="shrink-0 relative">
                              <a href={archivoMostrado} target="_blank" rel="noreferrer">
                                <img
                                  src={archivoMostrado}
                                  alt={p.nombre_arte || `Arte ${p.id}`}
                                  className={`w-16 h-16 object-cover rounded border ${archivoReemplazo ? 'border-amber-400 ring-2 ring-amber-400/40' : 'border-zinc-700'}`}
                                  onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                                />
                              </a>
                              {archivoReemplazo && (
                                <span className="absolute -top-1 -right-1 text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-500 text-black shadow">
                                  Nuevo
                                </span>
                              )}
                            </div>
                          );
                        })()}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${isDark ? 'bg-fuchsia-500/20 text-fuchsia-200' : 'bg-fuchsia-100 text-fuchsia-700'}`}>
                              v{p.version}
                            </span>
                            <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${estatusStyle(estatusMostrado)}`}>
                              {etiquetaMarca}
                            </span>
                            <span className={`text-sm font-semibold truncate ${isDark ? 'text-zinc-100' : 'text-gray-900'}`}>
                              {p.nombre_arte || `Arte #${p.id}`}
                            </span>
                            {p.formato && (
                              <span className={`text-[10px] px-1.5 py-0.5 rounded border ${isDark ? 'border-zinc-700 text-zinc-300' : 'border-gray-300 text-gray-600'}`} title="Formato">{p.formato}</span>
                            )}
                          </div>
                          {p.notas && (
                            <div className={`text-[11px] mt-1 whitespace-pre-wrap ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>
                              {p.notas}
                            </div>
                          )}
                          {marcaLocal && (
                            <div className={`mt-1.5 space-y-1 ${isDark ? 'text-zinc-300' : 'text-gray-700'}`}>
                              {marcaLocal.comentario && <div className="text-[11px] italic">Motivo: {marcaLocal.comentario}</div>}
                              {marcaLocal.archivo_adjunto_nombre && (
                                <div className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded border ${isDark ? 'bg-amber-500/15 border-amber-400/50 text-amber-200' : 'bg-amber-50 border-amber-300 text-amber-800'}`}>
                                  <FileImage className="h-3 w-3" />
                                  Arte reemplazado: {marcaLocal.archivo_adjunto_nombre}
                                  {p.archivo && (
                                    <a
                                      href={p.archivo}
                                      target="_blank"
                                      rel="noreferrer"
                                      className={`ml-1 underline text-[10px] font-normal ${isDark ? 'text-amber-300/80 hover:text-amber-200' : 'text-amber-700 hover:text-amber-900'}`}
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      ver original
                                    </a>
                                  )}
                                </div>
                              )}
                              {marcaLocal.enlace_adjunto && <div className="text-[11px] italic truncate">Enlace: {marcaLocal.enlace_adjunto}</div>}
                              {marcaLocal.referencia_nombre && <div className="text-[11px] italic truncate">Referencia: {marcaLocal.referencia_nombre}</div>}
                            </div>
                          )}
                          <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                            {p.archivo && (
                              <a href={p.archivo} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border ${isDark ? 'text-fuchsia-300 border-fuchsia-500/40 hover:bg-fuchsia-500/10' : 'text-fuchsia-700 border-fuchsia-300 hover:bg-fuchsia-50'}`}>
                                <FileImage className="h-3 w-3" /> Ver arte
                              </a>
                            )}
                            {p.enlace_externo && (
                              <a href={p.enlace_externo} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border ${isDark ? 'text-cyan-300 border-cyan-500/40 hover:bg-cyan-500/10' : 'text-cyan-700 border-cyan-300 hover:bg-cyan-50'}`}>
                                <ExternalLink className="h-3 w-3" /> Link
                              </a>
                            )}
                            {p.referencia && (
                              <a href={p.referencia} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border ${isDark ? 'text-amber-300 border-amber-500/40 hover:bg-amber-500/10' : 'text-amber-700 border-amber-300 hover:bg-amber-50'}`} title="Referencia adjunta al arte">
                                <FileImage className="h-3 w-3" /> Referencia
                              </a>
                            )}
                            {puedeRevisarEfectivo && esPendienteBD && !marcaLocal && (
                              <button
                                onClick={() => abrirEditor(p)}
                                disabled={finalizando}
                                className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded border transition-colors ${isDark ? 'border-sky-500/60 text-sky-100 bg-sky-500/15 hover:bg-sky-500/25' : 'border-sky-400 text-sky-800 bg-sky-50 hover:bg-sky-100'} disabled:opacity-50`}
                                title="Editar nombre, formato, enlace, referencia o reemplazar el archivo"
                              >
                                <Pencil className="h-3 w-3" /> Editar
                              </button>
                            )}
                            {puedeRevisarEfectivo && esPendienteEfectivo && (
                              <>
                                <button
                                  onClick={() => { resetForm(); setResolverForm({ modo: 'individual', accion: 'aprobar', pruebaId: p.id }); }}
                                  disabled={finalizando}
                                  className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded border transition-colors ${isDark ? 'border-emerald-500/60 text-emerald-100 bg-emerald-500/20 hover:bg-emerald-500/30' : 'border-emerald-400 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'} disabled:opacity-50`}
                                >
                                  <CheckCircle2 className="h-3 w-3" /> Aprobar
                                </button>
                                <button
                                  onClick={() => { resetForm(); setResolverForm({ modo: 'individual', accion: 'rechazar', pruebaId: p.id }); }}
                                  disabled={finalizando}
                                  className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded border transition-colors ${isDark ? 'border-red-500/60 text-red-100 bg-red-500/20 hover:bg-red-500/30' : 'border-red-400 text-red-800 bg-red-50 hover:bg-red-100'} disabled:opacity-50`}
                                >
                                  <XCircle className="h-3 w-3" /> Rechazar
                                </button>
                              </>
                            )}
                            {puedeRevisarEfectivo && marcaLocal && !finalizando && (
                              <button
                                onClick={() => deshacerMarca(p.id)}
                                className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded border transition-colors ${isDark ? 'border-zinc-600 text-zinc-300 hover:bg-zinc-700' : 'border-gray-300 text-gray-700 hover:bg-gray-100'}`}
                              >
                                Deshacer marca
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                    {/* Sub-form inline debajo del arte seleccionado */}
                    {seleccionada && (
                      <div className="mt-2 ml-4">
                        {renderSubForm('individual')}
                      </div>
                    )}
                    {editorArte?.pruebaId === p.id && (
                      <div className="mt-2 ml-4">
                        {renderEditorArte()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Jos 2026-12-17 (Asana 1216760439486661): Diseño agrega artes a la carpeta activa. */}
          {renderAgregarArte()}

          {/* Sub-form masivo (al final de la lista) */}
          {renderSubForm('masivo')}

          {/* Jos 2026-12-29 (Asana 1216760439486661): bitácora compartida dentro
              de la tarea real de Revisión de artes. */}
          <BitacoraTareaArtes tareaId={tarea.id} isDark={isDark} defaultOpen={false} />
        </div>

        {/* Footer */}
        <div className={`shrink-0 px-5 py-3 flex items-center justify-between gap-2 border-t flex-wrap ${isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-gray-200 bg-gray-50/60'}`}>
          {/* Resumen a la izquierda */}
          {(() => {
            const pendientesSinMarca = pendientesTotales.filter(p => !marcasLocales.has(p.id)).length;
            const marcados = marcasLocales.size;
            const total = pendientesTotales.length;
            return (
              <div className={`text-[11px] ${isDark ? 'text-zinc-400' : 'text-gray-600'}`}>
                {total > 0 ? (
                  pendientesSinMarca > 0
                    ? <>Marca cada arte antes de finalizar <span className="font-semibold">({marcados} de {total})</span></>
                    : <span className={isDark ? 'text-emerald-300 font-semibold' : 'text-emerald-700 font-semibold'}>Todos los artes están marcados ✓</span>
                ) : <span>No hay artes pendientes</span>}
                {finalizarError && (
                  <div className={`mt-1 text-[11px] ${isDark ? 'text-red-300' : 'text-red-700'}`}>{finalizarError}</div>
                )}
              </div>
            );
          })()}

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              disabled={finalizando}
              className={`text-xs font-semibold px-4 py-2 rounded border transition-colors ${isDark ? 'border-zinc-700 text-zinc-200 bg-zinc-800 hover:bg-zinc-700' : 'border-gray-300 text-gray-800 bg-white hover:bg-gray-50'} disabled:opacity-50`}
            >
              Cerrar
            </button>
            {puedeRevisarEfectivo && pendientesTotales.length > 0 && (() => {
              const pendientesSinMarca = pendientesTotales.filter(p => !marcasLocales.has(p.id)).length;
              const puedeFinalizar = pendientesSinMarca === 0 && marcasLocales.size > 0;
              return (
                <button
                  onClick={finalizarRevision}
                  disabled={!puedeFinalizar || finalizando}
                  title={!puedeFinalizar ? 'Marca todos los artes antes de finalizar' : 'Aplica todas las resoluciones y cierra la tarea'}
                  className={`inline-flex items-center gap-1 text-xs font-semibold px-4 py-2 rounded border transition-colors ${isDark ? 'border-fuchsia-500/60 text-fuchsia-100 bg-fuchsia-500/20 hover:bg-fuchsia-500/30' : 'border-fuchsia-400 text-fuchsia-800 bg-fuchsia-50 hover:bg-fuchsia-100'} disabled:opacity-40 disabled:cursor-not-allowed`}
                >
                  {finalizando ? <Loader2 className="h-3 w-3 animate-spin" /> : <Flag className="h-3 w-3" />}
                  {finalizando ? 'Finalizando...' : 'Finalizar revisión'}
                </button>
              );
            })()}
          </div>
        </div>
      </div>
    </div>
  );
}
