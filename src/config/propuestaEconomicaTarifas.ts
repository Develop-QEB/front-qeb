// Tarifas publicadas 2027 de Grupo IMU ("TARIFAS 2027", vigencia al 31 de
// diciembre del 2027). Son netas y no incluyen costos de producción.
//
// Se usan para prellenar la columna "Tarifa Publicada" de la Propuesta
// Económica según plaza + medio + formato. Las llaves son los nombres del
// catálogo (propuestaEconomicaCatalogo.ts), con su misma ortografía.
//
// El kiosco digital de Guadalajara, el Módulo C de Mi Macro y siete bajo
// puentes no existían en el catálogo del Excel: se agregaron a partir de este
// tarifario.
//
// Lo que NO tiene tarifa en el documento (WiFi, aeropuertos fuera de AICM,
// Mi Macro Aeropuerto, Parabús largo/copete, Bajo Puente Gran Terraza…)
// devuelve [] y la tarifa se sigue capturando a mano.

export const TARIFAS_ANIO = 2027;

export interface OpcionTarifa {
  /** Nombre del circuito / tipo / presentación, tal como viene en el tarifario. */
  etiqueta: string;
  tarifa: number;
}

const una = (etiqueta: string, tarifa: number): OpcionTarifa[] => [{ etiqueta, tarifa }];

const CDMX = 'CDMX y A.M.';
const GDL = 'Guadalajara';
const MTY = 'Monterrey';
const PLAZAS_PRINCIPALES = [CDMX, GDL, MTY];

// ── Vía pública: Parabús / Columna ──
const PARABUS_FIJO_PRINCIPALES: OpcionTarifa[] = [
  { etiqueta: 'Cobertura', tarifa: 10000 },
  { etiqueta: 'Premier', tarifa: 15000 },
];
const PARABUS_FIJO_INTERIOR = 6200;
const PARABUS_DIGITAL_PRINCIPALES = 15500;
const PARABUS_DIGITAL_PUEBLA_MERIDA = 10600;
const PLAZAS_DIGITAL_INTERIOR = ['Puebla', 'Mérida'];

// ── Kioscos (fijo) ──
const KIOSCOS: Record<string, OpcionTarifa[]> = {
  [CDMX]: una('Periódicos', 52600),
  [GDL]: una('Flores y periódicos', 70100),
  [MTY]: una('Flores y periódicos', 70100),
  'Aguascalientes': una('Periódicos', 45200),
  'San Luis': una('Periódicos', 45200),
  'León': una('Periódicos', 45200),
  'Pachuca': una('Periódicos', 45200),
  'Veracruz': una('Periódicos', 45200),
};

const KIOSCO_DIGITAL_GDL = 33000;

// ── Medios con tarifa única por plaza ──
const POR_PLAZA_Y_MEDIO: Record<string, Record<string, OpcionTarifa[]>> = {
  [CDMX]: {
    'Boleros': una('Boleros', 4000),
    'Puentes Peatonales': una('Estado de México', 90500),
    'Cartelera Digital': una('Estado de México', 80300),
    // Bajo puentes
    'Bajo Puente Colorines': [
      { etiqueta: '6 páneles (sentido A o B)', tarifa: 348000 },
      { etiqueta: '2 páneles (sentido A o B)', tarifa: 116500 },
    ],
    'Bajo Puente Géografos': una('2 páneles', 212200),
    'Bajo Puente Av. Fuentes': una('1 pánel', 117000),
    'Bajo Puente Lomas Verdes': una('2 páneles', 408200),
    'Bajo Puente Circuito del Parque': una('2 páneles', 253800),
    'Bajo Puente La Marina': una('2 páneles por sentido (A, A1, B, B1)', 137800),
    'Bajo Puente Plaza Jardines': una('2 páneles', 161200),
    'Bajo Puente Jardines de San Mateo': una('Sentido A · 2 o 4 páneles', 161200),
    'Bajo Puente Los Remedios': una('2 páneles', 175000),
    'Bajo Puente Parque de Chapultepec': una('2 páneles', 408200),
    'Bajo Puente Toreo Norte-Sur': una('2 páneles', 408200),
    'Bajo Puente Toreo Sur-Norte': una('2 páneles', 408200),
  },
  [GDL]: {
    'Puentes Peatonales': una('Guadalajara', 80300),
    // Mi Macro Periférico
    'Vitral Interno Mi Macro Periférico': una('Estaciones · Vidrio interior', 44200),
    'Vitral Externo Mi Marco Periférico': una('Estaciones · Vidrio exterior', 33300),
    'Mupi Interno Mi Macro Periferico': una('Estaciones · MUPI interior', 4500),
    'Macro Valla Mi Macro Periferico Módulo A (15 paneles)': una('Módulo tipo A', 176800),
    'Macro Valla Mi Macro Periferico Módulo B ( 11 paneles)': una('Módulo tipo B', 132600),
    'Macro Valla Mi Macro Periferico Módulo C': una('Módulo tipo C', 99300),
    'Mi Macro Parabus Externo': una('Macro parabús', 31600),
  },
  'Toluca': {
    'Cartelera Digital': una('Toluca / Metepec', 80300),
  },
};

// ── AICM digitales (solo Digital Tradicional) ──
const AICM_PLAZA = 'AICM - CDMX';
const AICM_FORMATO = 'Digital Tradicional';
const AICM: Record<string, number> = {
  'Gran Pantalla Llegadas Nacionales - T1': 260800,
  'Pantalla Ambulatorio Acceso - T1': 208600,
  'Pantalla Sala Última Espera Nacional - T1': 187600,
  'Pantalla Puerta 10 Pasillo Salas Última Espera Nacional - T1': 208600,
  'Pantalla a Migración - T1': 187600,
  'Dupla de Pantallas Sincronizadas hacia Baggage Internacional - T1': 333000,
  'Circuito de 8 Pantallas Llegadas Internacional - T1': 408600,
  'Circuito de 5 Pantallas Salas de Última Espera Internacional - T1': 426900,
  'Pantalla Pasillo Salas VIP - T1': 187600,
  'Pantalla Llegadas Internacionales - T1': 208600,
  'Pantalla Sala Última Espera Internacional - T2': 208600,
};

function tarifasViaPublica(plaza: string, medio: string, formato: string): OpcionTarifa[] {
  if (medio === 'Parabuses' || medio === 'Columnas') {
    if (!formato) return [];
    const principal = PLAZAS_PRINCIPALES.includes(plaza);
    if (formato === 'Fijo') {
      return principal ? PARABUS_FIJO_PRINCIPALES : una('Interior de la república', PARABUS_FIJO_INTERIOR);
    }
    if (principal) return una('Digital', PARABUS_DIGITAL_PRINCIPALES);
    if (PLAZAS_DIGITAL_INTERIOR.includes(plaza)) return una('Digital', PARABUS_DIGITAL_PUEBLA_MERIDA);
    return [];
  }
  if (medio === 'Kioscos') {
    // Guadalajara es la única plaza con kiosco digital: ahí la tarifa depende del formato.
    if (plaza === GDL) {
      if (!formato) return [];
      if (formato !== 'Fijo') return una('Digital', KIOSCO_DIGITAL_GDL);
    }
    return KIOSCOS[plaza] || [];
  }
  return POR_PLAZA_Y_MEDIO[plaza]?.[medio] || [];
}

/**
 * Tarifas publicadas que aplican a una fila.
 *  - []          → el tarifario no la cubre: se captura a mano.
 *  - 1 elemento  → se prellena sola.
 *  - 2 o más     → el asesor elige (p. ej. circuito Cobertura o Premier).
 */
export function tarifasPublicadas(
  seccion: 'viaPublica' | 'aeropuertos' | 'wifi',
  plaza: string,
  medio: string,
  formato: string,
): OpcionTarifa[] {
  if (!plaza || !medio) return [];
  if (seccion === 'viaPublica') return tarifasViaPublica(plaza, medio, formato);
  if (seccion === 'aeropuertos') {
    if (plaza !== AICM_PLAZA || formato !== AICM_FORMATO) return [];
    const t = AICM[medio];
    return t ? una(AICM_FORMATO, t) : [];
  }
  return [];
}
