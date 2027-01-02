// APP B10 · Catálogo de las cargas de datos: qué fichero hay que subir, de qué hoja, en qué módulo y quién lo usa.
// Es la fuente de Administración › Actualización de datos.
//
// AL AÑADIR UN MÓDULO QUE SE ACTUALIZA CON UN FICHERO: añadir aquí su carga (y su ficha en js/ayuda.js).
//   id:         identificador único.
//   area:       área del menú (Operaciones, Finanzas, Personas, Comercial).
//   datos:      qué datos son, en una frase corta.
//   fichero:    nombre del fichero tal y como está en la carpeta (AAAA = año).
//   patron:     expresión para comprobar que el fichero que se subió es el que toca.
//   hoja:       hoja que lee la app.
//   carpeta:    dónde está el fichero (null = no consta).
//   sube:       { txt: módulo que los enseña, ruta: #ruta }. El fichero se sube siempre en Actualización de datos (js/subidas.js).
//   permiso:    módulo cuyo permiso de edición permite subirlo («admin» = solo administradores), como en la base de datos.
//   auto:       { dias (0 = domingo), hora, txt } si lo sube sola la tarea programada; corto: nombre para el aviso de Inicio.
//   usan:       otros módulos que leen estos datos.
//   frecuencia: "semanal" | "mensual" | "anual" (propuesta; ver UMBRALES).
//   fuente:     de dónde sale la última carga:
//                 { t:"cargas", tipo }   → core.cargas (una fila por carga)
//                 { t:"cierre" | "margen" | "real" } → finanzas.cierre_cargas / margen_cargas / real_cargas (una fila por año)
//   control:    "dias" (días desde la fecha de los datos) | "mes" (último mes con datos) | "info" (sin semáforo).
//   porAnio:    true si se sube un fichero por año.
//   nota:       aviso o paso previo.

export const CARPETA_DATOS = "OneDrive - ALMESA ALME S.A\\2-B10\\Contabilidad\\Cierres\\Claude\\Datos análisis";

// Días a partir de los cuales una carga pasa a «revisar» (ámbar) y a «atrasada» (rojo)
export const UMBRALES = { semanal:[8, 15], mensual:[35, 50], anual:[380, 420] };

export const CARGAS = [
  // ---------------- Operaciones ----------------
  { id:"facturas_compra", permiso:"admin", corto:"Facturas de compra", auto:{ dias:[1,2,3,4,5], hora:"20:15", txt:"lunes a viernes, 20:15" }, area:"Operaciones", datos:"Líneas de facturas de compra a proveedores",
    fichero:"Lineas_facturas_compras_anual_con_clasificación AAAA.xlsx", patron:/lineas_facturas_compras/i, hoja:"Datos",
    carpeta:CARPETA_DATOS, sube:{ txt:"Operaciones › Facturas Proveed.", ruta:"compras" },
    usan:["Planificador de compras (precio de la última factura)"], frecuencia:"semanal",
    fuente:{ t:"cargas", tipo:"facturas_compra" }, control:"dias" },
  { id:"stock", permiso:"planificador", corto:"Stock", auto:{ dias:[5], hora:"20:00", txt:"viernes, 20:00" }, area:"Operaciones", datos:"Stock de AX (INVENTSUM)",
    fichero:"b10_Listado_INVENTSUM_COMPRAS_v100.xlsx", patron:/inventsum/i, hoja:"INVENTSUM",
    carpeta:CARPETA_DATOS, sube:{ txt:"Operaciones › Planificador de compras", ruta:"proveedores" },
    usan:["Evolución del stock"], frecuencia:"semanal",
    fuente:{ t:"cargas", tipo:"stock" }, control:"dias",
    nota:"La sube la tarea programada «Actualizar Inventsum B10», con la sesión iniciada en el ordenador. Si sale atrasada, revisa el registro en Claude outputs\\Logs." },

  // ---------------- Finanzas ----------------
  { id:"tesoreria_proveedores", permiso:"tesoreria_prov", corto:"Pagos a proveedores", auto:{ dias:[1,2,3,4,5], hora:"21:00", txt:"lunes a viernes, 21:00" }, area:"Finanzas", datos:"Partidas de proveedores pendientes de pago",
    fichero:"b10_transacciones_proveedores_abiertas_v1.xlsx", patron:/transacciones_proveedores_abiertas/i, hoja:"VENDTRANSOPEN",
    carpeta:CARPETA_DATOS, sube:{ txt:"Finanzas › Pagos a proveedores", ruta:"tesoreria-proveedores" },
    usan:[], frecuencia:"semanal",
    fuente:{ t:"cargas", tipo:"tesoreria_proveedores" }, control:"dias",
    nota:"Solo se cargan las partidas con vencimiento entre el 01/01/2025 y el 31/12/2049 (si AX trae 01/01/1900, se usa la fecha de la transacción)." },
  { id:"tesoreria_clientes", permiso:"tesoreria_cli", corto:"Cobros de clientes", auto:{ dias:[1,2,3,4,5], hora:"20:00", txt:"lunes a viernes, 20:00" }, area:"Finanzas", datos:"Facturas de clientes pendientes de cobro",
    fichero:"b10_transacciones_clientes_abiertas_v1.xlsx", patron:/transacciones_clientes_abiertas/i, hoja:"CustTransOpen",
    carpeta:CARPETA_DATOS, sube:{ txt:"Finanzas › Cobros de clientes", ruta:"tesoreria-clientes" },
    usan:["CRM › ficha del cliente (pendiente de cobro)"], frecuencia:"semanal",
    fuente:{ t:"cargas", tipo:"tesoreria_clientes" }, control:"dias" },
  { id:"cierres", permiso:"cierres", area:"Finanzas", datos:"Asientos contables del cierre",
    fichero:"Cierre AAAA.xlsx", patron:/^cierre \d{4}/i, hoja:"Combinar1",
    carpeta:CARPETA_DATOS, sube:{ txt:"Finanzas › Cierres internos", ruta:"cierres" },
    usan:["Cierres oficiales", "Personas › Costes de personal (ETT, cuenta 640400001)"], frecuencia:"mensual", porAnio:true,
    fuente:{ t:"cierre" }, control:"mes",
    nota:"La hoja Combinar1 son los apuntes del LedgerTrans de AX más los ajustes de Excel (en la carpeta está LedgerTrans_todo_AAAA.xlsx). Tras subirlo, marca el último mes cerrado en «Años…»." },
  { id:"margenes", permiso:"margenes", area:"Finanzas", datos:"Venta con coste estándar de fabricación",
    fichero:"B10_Margenes_Comerciales_….xlsx (v7 o posterior)", patron:/margenes_comerciales/i, hoja:"Ventas_Coste",
    carpeta:null, sube:{ txt:"Finanzas › Márgenes por producto", ruta:"margenes" },
    usan:[], frecuencia:"mensual", porAnio:true,
    fuente:{ t:"margen" }, control:"mes",
    nota:"El Excel tiene que estar calculado y guardado antes de subirlo (la app lee valores, no fórmulas)." },
  { id:"inventario", permiso:"inventario", area:"Finanzas", datos:"Inventario valorado al cierre de mes",
    fichero:"Inventario_valorado_carga_<meses>.xlsx", patron:/inventario_valorado_carga/i, hoja:"Cierres · Lineas · Capas",
    carpeta:"OneDrive - ALMESA ALME S.A\\2-B10\\Contabilidad\\Cierres\\2026\\Claude\\Ficheros inventarios actualizados",
    sube:{ txt:"Finanzas › Inventario valorado", ruta:"inventario" },
    usan:[], frecuencia:"mensual",
    fuente:{ t:"inventario" }, control:"mes",
    nota:"Paso previo: preparar el Excel de carga con la valoración del mes a partir de Resumen_MOV_STOCK_x_tipo_con_medidas_v200.xlsm (hojas DATOS y Costes), las facturas de compra, los acuerdos comerciales (b10_AcuerdosComerciales, sin filtro de fecha) y los escandallos de platos. Al subirlo se sincroniza el estado comercial de los artículos con la «@» de la descripción de AX. La hoja «Movimientos» sustituye los movimientos del año en curso (provisión por depreciación); los años cerrados 2023-2025 se cargaron una vez con «Inventario_movimientos_2023-2026.xlsx»." },
  { id:"real_presupuestos", permiso:"presupuestos", area:"Finanzas", datos:"Gasto real de años anteriores para Presupuestos",
    fichero:"Cierre AAAA.xlsx", patron:/^cierre \d{4}/i, hoja:"Combinar1",
    carpeta:CARPETA_DATOS, sube:{ txt:"Finanzas › Presupuestos", ruta:"presupuestos" },
    usan:[], frecuencia:"anual", porAnio:true,
    fuente:{ t:"real" }, control:"info",
    nota:"No se sube desde la app: se carga aparte (script en Supabase), un año entero cada vez. Hay que hacerlo antes de preparar el presupuesto del año siguiente." },

  // ---------------- Personas ----------------
  { id:"rrhh_nomina", permiso:"rrhh", area:"Personas", datos:"Nómina del mes (imputación de costes)",
    fichero:"Imputación de costes (fichero mensual de nóminas, o el de la paga extra)", patron:/imputaci/i, hoja:"—",
    carpeta:null, sube:{ txt:"Personas › Costes de personal", ruta:"personas-costes" },
    usan:[], frecuencia:"mensual",
    fuente:{ t:"cargas", tipo:"rrhh_nomina" }, control:"mes" },

  // ---------------- Comercial ----------------
  { id:"pedidos_venta", permiso:"demanda", corto:"Pedidos de venta", auto:{ dias:[1,2,3,4,5], hora:"21:00", txt:"lunes a viernes, 21:00" }, area:"Comercial", datos:"Pedidos de venta",
    fichero:"Diario_Demanda_Cartera_v1 AAAA.xlsx", patron:/diario_demanda_cartera/i, hoja:"AC.Pedidos",
    carpeta:CARPETA_DATOS, sube:{ txt:"Comercial › Análisis de la demanda", ruta:"demanda" },
    usan:[], frecuencia:"semanal", porAnio:true,
    fuente:{ t:"cargas", tipo:"pedidos_venta" }, control:"dias" },
  { id:"cartera", permiso:"demanda", corto:"Cartera", auto:{ dias:[1,2,3,4,5], hora:"21:00", txt:"lunes a viernes, 21:00" }, area:"Comercial", datos:"Cartera de pedidos pendientes de servir",
    fichero:"Diario_Demanda_Cartera_v1 AAAA.xlsx", patron:/diario_demanda_cartera/i, hoja:"CarteraPendiente",
    carpeta:CARPETA_DATOS, sube:{ txt:"Comercial › Análisis de la demanda", ruta:"demanda" },
    usan:["Comercial › Análisis de la demanda › Cartera","CRM › ficha del cliente (cartera)"], frecuencia:"semanal",
    fuente:{ t:"cargas", tipo:"cartera" }, control:"dias",
    nota:"Se carga a la vez que los pedidos, con el mismo fichero (solo si trae la hoja CarteraPendiente)." },
  { id:"clientes_agente", permiso:"demanda", corto:"Agente de cada cliente", auto:{ dias:[1,2,3,4,5], hora:"21:00", txt:"lunes a viernes, 21:00" }, area:"Comercial", datos:"Agente asignado a cada cliente",
    fichero:"Diario_Demanda_Cartera_v1 AAAA.xlsx", patron:/diario_demanda_cartera/i, hoja:"ClienteConPais",
    carpeta:CARPETA_DATOS, sube:{ txt:"Comercial › Análisis de la demanda", ruta:"demanda" },
    usan:["Comercial › Análisis de la demanda (filtro y ranking de agentes)"], frecuencia:"semanal",
    fuente:{ t:"cargas", tipo:"clientes_agente" }, control:"dias",
    nota:"Se carga a la vez que los pedidos, con el mismo fichero (hoja ClienteConPais: ACCOUNTNUM, SALESGROUP, NAME_SalesGroup…)." },
  { id:"facturas_venta", permiso:"rappels", area:"Comercial", datos:"Líneas de facturas de venta",
    fichero:"b10_lineas_de_factura_anual_AAAA_v1.xlsm", patron:/lineas_de_factura_anual/i, hoja:"AC.Facturas",
    carpeta:CARPETA_DATOS, sube:{ txt:"Comercial › Rappels de clientes", ruta:"rappels" },
    usan:["Comercial › Análisis facturación","Comercial › Maestro datos › Incoterm","CRM › ficha del cliente (facturas)"], frecuencia:"mensual", porAnio:true,
    fuente:{ t:"cargas", tipo:"facturas_venta" }, control:"dias",
    nota:"El Excel se refresca solo cada noche, pero todavía hay que subirlo a mano." },
  { id:"incidencias", permiso:"incidencias", corto:"Incidencias SAT", auto:{ dias:[1,2,3,4,5], hora:"21:00", txt:"lunes a viernes, 21:00" }, area:"Comercial", datos:"Expedientes de incidencia del SAT",
    fichero:"b10_Incidencias_v200.xlsx", patron:/b10_incidencias/i, hoja:"INCIDENCIAS",
    carpeta:CARPETA_DATOS, sube:{ txt:"Comercial › Incidencias SAT", ruta:"incidencias" },
    usan:["CRM › ficha del cliente (incidencias)"], frecuencia:"semanal",
    fuente:{ t:"cargas", tipo:"incidencias" }, control:"dias",
    nota:"Trae todo el histórico desde 2024: se sustituyen todas las incidencias en cada carga. En la carpeta está como b10_Incidencias_v200-DEV.xlsx." },
  { id:"clientes_ax", permiso:"crm", area:"Comercial", datos:"Maestro de clientes de AX",
    fichero:"RevisionFichaDeClientes_v1.xlsx", patron:/revisionfichadeclientes/i, hoja:"clientes",
    carpeta:CARPETA_DATOS, sube:{ txt:"Comercial › CRM › Maestro de clientes", ruta:"crm-clientes" },
    usan:["CRM › Plantillas clientes (grupos y clientes)"], frecuencia:"mensual",
    fuente:{ t:"cargas", tipo:"clientes_ax" }, control:"dias",
    nota:"Se sustituyen todos los clientes en cada carga." },
];

// Ficheros de la carpeta que no se suben a la app (para no confundirlos)
export const NO_SE_SUBEN = [
  { fichero:"LedgerTrans_todo_AAAA.xlsx", nota:"Apuntes contables de AX. No se sube: lo que se sube es el Cierre AAAA.xlsx (hoja Combinar1)." },
  { fichero:"b10_AcuerdosComerciales.xlsx", nota:"No se sube directamente: se usa para preparar el Excel de carga del inventario valorado (tarifas B10IMP y acuerdos comerciales)." },
  { fichero:"b10_PSs_pesos_volumen_y_densidades_v100.xlsx", nota:"No se carga en la app." },
  { fichero:"Vacaciones trabajadores (carpeta)", nota:"Calendarios en Excel; las vacaciones se introducen en la propia app." },
];
