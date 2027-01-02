# APP B10 · Gestión

Aplicación web interna de B10. Los datos viven en Supabase (proyecto B10) y el código en este repositorio.

Versión 0.9.0: **Compras** (análisis de facturas por proveedor y por referencia), **Planificador de compras** (revisión de artículos, pedidos lanzados con versiones y previsión de pagos de importaciones) y **Gestión de usuarios** con contraseñas.

## Estructura

```
index.html                  Página de la app
css/estilos.css             Estilos (modo claro y oscuro)
js/config.js                Dirección de Supabase y clave pública  <-- revisar al instalar
js/app.js                   Inicio de sesión, permisos y navegación
js/util.js                  Utilidades comunes (formatos, desplegables, Excel)
js/modulos/compras.js       Módulo Compras: análisis por proveedor
js/modulos/planificador.js  Planificador de compras, pedidos lanzados y previsión de pagos
js/modulos/usuarios.js      Gestión de usuarios y permisos (solo administradores)
supabase/migrations/        Scripts SQL de la base de datos, en orden
```

## Base de datos (Supabase)

Los scripts de `supabase/migrations` se ejecutan en orden en Supabase > SQL Editor. Los 01 a 04 ya están aplicados.
Para esta versión hay que ejecutar **05_vistas_compras.sql**.

Esquemas: `core` (usuarios, permisos, cargas, auditoría), `maestros` (proveedores, artículos), `ax` (datos importados de AX),
`compras` (previsión de venta y pedidos de importación). Los cuatro deben estar en Settings > Data API > Exposed schemas (ya configurado).

## Puesta en marcha

1. **Clave pública**: en Supabase > Project Settings > API Keys, copia la clave pública
   (`anon` / `public`, o la *Publishable key*) y pégala en `js/config.js` en `SUPABASE_KEY`.
   Nunca uses la clave `service_role` ni la *Secret key*.
2. **GitHub**: crea un repositorio **privado** llamado `app-b10` y sube todos estos ficheros
   (Add file > Upload files, arrastrando el contenido de la carpeta).
3. **Netlify** (gratuito, permite uso empresarial): Add new site > Import an existing project > GitHub >
   repositorio `app-b10`. Deja vacío el comando de build y pon `/` como directorio de publicación. Deploy.
   En Site configuration > Change site name puedes dejarlo como `b10-app.github.io/app-b10` o similar.
4. **Supabase > Authentication > URL Configuration**: en *Site URL* pon la dirección de Netlify
   (por ejemplo `https://b10-app.github.io/app-b10`) y añádela también en *Redirect URLs*.
5. Entra en la dirección de Netlify con tu correo y contraseña.

Cada cambio que se suba a GitHub se publica solo en Netlify en un minuto.

## Usuarios

- Acceso con correo y contraseña. El registro libre está desactivado: solo entran los usuarios que crea un administrador.
- Alta: en la APP, Gestión de usuarios > Nuevo usuario (nombre, correo, contraseña temporal y permisos por módulo).
  Al entrar por primera vez, el usuario tiene que elegir su propia contraseña.
- Si alguien olvida la contraseña: Gestión de usuarios > Nueva contraseña (se genera una temporal).
- Cada usuario puede cambiar su contraseña desde el botón «Contraseña».
- Permisos por módulo: Sin acceso, Visualización (ver, filtrar y exportar) o Edición. Los aplica la base de datos.
- Scripts relacionados: supabase/migrations/06_usuarios_con_contrasena.sql

## Tesorería · Facturas de proveedores pendientes de pago

Hoja «Proveedores» del Excel Tesoreria.xlsx en `tesoreria.facturas_proveedores` (migración 18). Pendiente de pago =
columna «Riesgo» (se muestra en positivo; los abonos, en negativo). Forma de pago = columna «Banco», con nombres
legibles en `tesoreria.formas_pago`. Vencida = vencimiento anterior a hoy. Para actualizar: en el propio módulo,
«Actualizar datos», eligiendo el Tesoreria.xlsx (se sustituyen todos los datos).

## Tesorería · Facturas de clientes pendientes de cobro

Módulo `tesoreria_cli` (carpeta Tesorería, ruta `#tesoreria-clientes`, migración 31). Hoja «CustTransOpen» del Excel de
transacciones abiertas de clientes de AX en `tesoreria.facturas_clientes`. Pendiente de cobro = AMOUNTMST (positivo = a cobrar;
negativo = abono o cobro a cuenta). Estado = POSTINGPROFILE (General, Remesa, Impago, Cartera, Dotación), filtro principal arriba;
por defecto General + Impago. Vista en árbol Mercado (Extranjeros) › Agrupación sistema cobro › Nombre (NAME);
al pulsar un cliente se abre su ficha (nombre y modo de pago arriba; facturas con nº, fecha, vencimiento y saldo acumulado).
Meses de vencimiento desplegables en vencida / no vencida (fuera de los 12 meses anteriores y posteriores,
por años o «posteriores»). Vencida = vencimiento anterior a hoy. Filtros por todos los campos. Para actualizar: «Actualizar con Excel»
(se valida antes de cargar y se sustituyen todos los datos).

## Tesorería · Gestión del cobro

En la ficha de cada cliente (módulo `tesoreria_cli`, migración 32) se registran las acciones de cobro en `tesoreria.gestion_cobro`
(por código de cliente, no se borra al actualizar el Excel): fecha, tipo (llamada, email, carta/burofax, visita, promesa o acuerdo de pago),
nota, promesa de pago (importe y fecha), próxima acción y su fecha (por defecto a 7 días; vacía = sin seguimiento). Al registrar una acción,
la pendiente anterior queda hecha. En la tabla, cada cliente muestra «próx. dd/mm» (en rojo si está atrasada) o la fecha de la última acción;
el indicador «Acciones de cobro para hoy o atrasadas» filtra esos clientes. Indicador «Riesgo en remesas»: efectos remesados no vencidos
(cuando el filtro Estado no incluye Remesa). Exportaciones con columnas de gestión y hoja de historial en el extracto del cliente.

## Comercial · Análisis de la demanda

Diario de pedidos de venta de AX (hoja «AC.Pedidos» del Excel Diario_Demanda_Cartera) en `ax.pedidos_venta_diario`
y cartera pendiente («CarteraPendiente») en `ax.cartera_pendiente` (migraciones 15 y 16). Las agregaciones se calculan
en la base de datos con las funciones `comercial.demanda_*`. Para actualizar un año: en el propio módulo,
«Actualizar con Excel», eligiendo el Excel de ese año (sustituye ese año y la cartera).

Rehecho el 13/12/2026 (v0.54.0). Pestaña «Inicio» (migración 62): `comercial.demanda_inicio(p, d1, h1, d0, h0)` devuelve
los KPIs del periodo y del mismo periodo del año anterior y los repartos por agente, cliente, grupo de cliente y familia;
`comercial.demanda_estado_clientes(p, ref)` clasifica cada cliente (en riesgo / inactivo / perdido) por su intervalo
habitual de compra. La evolución mensual usa `comercial.demanda_serie` y los desplegables `comercial.demanda_opciones`.
Migración 63: `demanda_inicio` en una sola pasada (la 62 superaba el tiempo máximo con los datos reales).
v0.55.0 (migración 64): diseño del dashboard comercial de AKSIS; `demanda_inicio` añade el reparto por UEN y las listas
de clientes nuevos y recuperados del periodo. Al pulsar una fila del ranking se abre su evolución mensual (formato Cierres).
v0.56.0 (migración 65): la historia de nuevos/recuperados se consulta por índice (cliente, fecha) solo para los clientes
del periodo (con filtros, la 64 superaba el tiempo máximo); reparto por producto dentro de cada familia.
v0.57.0 (migración 66): ranking por país.
v0.58.0 (migración 67): filtro de producto y selector importe / unidades (`demanda_inicio` devuelve también las unidades).
v0.58.1: el selector de unidades solo aparece con el filtro de producto puesto y en el detalle de un producto.
v0.59.0 (migración 68): pestaña «Cartera» (ax.cartera_pendiente, hoja CarteraPendiente). `comercial.cartera_lineas(p)` devuelve
las líneas con los mismos filtros; grupo de cliente, delegado, zona, país y provincia se toman del último pedido del cliente.
v0.63.0 (migración 69): agente del cliente desde la hoja ClienteConPais (`ax.clientes_agente`, vista `comercial.cliente_actual`
con el delegado del último pedido); el filtro y el ranking de agentes y delegados van por el cliente, para toda su historia.
Filtros en cascada (`comercial.demanda_opciones_f(dim, p)`), filtro de provincia del cliente, sin zona. Estados de los clientes
por plazos fijos (6, 12 y 24 meses sin comprar). Delegado desde la columna «Delegados».

## Plan de Acción del P.E.

Carpeta `plan/`: app de seguimiento del plan estratégico (planes › líneas estratégicas › acciones clave ›
actividades › tareas), con vistas de lista, calendario, cronograma y responsables. Se abre dentro de APP B10
(ruta `#plan`) y comparte su inicio de sesión. Datos en el esquema `plan` de Supabase (migración 14).
Permisos: Gestión de usuarios > Plan de Acción del P.E. (Visualización = solo consulta; Edición = crea y modifica).

## Personas · Vacaciones

Módulo `vacaciones` (carpeta Personas, ruta `#vacaciones`, migración 27). Tablas `rrhh.vac_calendarios` (año, días por defecto —34 laborables—, días laborables de la semana), `rrhh.vac_festivos` (festivos del año: nacional, autonómico, local o de empresa) y `rrhh.vac_saldos` (por persona y año: días del año y pendientes de años anteriores). Los periodos de vacaciones son filas de `rrhh.ausencias` con tipo «Vacaciones» (columna `dias` para ajustar a mano, p. ej. medio día). Los días se cuentan en laborables del calendario y se descuentan primero los de años anteriores. Cada año se crea un calendario nuevo y se pueden traspasar los pendientes del anterior. Informe PDF por trabajador con jsPDF + autotable (jsDelivr, unpkg de reserva). La migración 27 añade también `rrhh.cambiar_codigo(id, nuevo)` para corregir el código de una persona (actualiza sus nóminas).

## Personas · Organigrama

Módulo `organigrama` (carpeta Personas, ruta `#organigrama`, migración 24). Tablas `rrhh.organigramas` (título, subtítulo, nota) y `rrhh.organigrama_nodos` (dirección general, apoyo a DG/staff, direcciones/pilares y departamentos, con responsable, descripción y orden). Se pueden tener varios organigramas (versiones o empresas), duplicarlos y exportarlos a PowerPoint (pptxgenjs desde jsDelivr, con unpkg de reserva) con formas y textos editables; la vista en pantalla usa la misma geometría que la diapositiva.

## Personas · Costes de personal

Desde la versión 0.12 la introducción de datos maestros va en un módulo aparte, **Formulario introducción de datos** (código `datos`, ruta `#datos`, migración 23): pestañas *Personas* (fichas, altas, bajas, ausencias) y *Estructura de departamentos* (clasificación › departamento › puesto). Ver y editar esas tablas se permite con `datos` o con `rrhh`; los importes de nómina siguen solo con `rrhh`. El módulo de costes queda con Resumen, Por sección, Por empleado y ETT.

Módulo «rrhh» (carpeta Personas). Esquema `rrhh` de Supabase (migración 19; después añadir `rrhh` en Settings > Data API > Exposed schemas).
- `rrhh.personas`: ficha de cada persona (nómina, ETT o externo) con clasificación (M.O.D/M.O.I/M.O.E), departamento, contrato, alta y baja.
  Al dar de alta desde la app se piden los datos obligatorios. Los cambios quedan en `rrhh.movimientos`.
- `rrhh.nomina_mensual`: se carga desde la app con el fichero mensual «Imputación de costes» (y aparte el de paga extra; no el de totales).
  Las personas nuevas del fichero se dan de alta solas con la ficha incompleta.
- `rrhh.ett_periodos`: contratos de puesta a disposición de cada persona de ETT.
- Coste de ETT: facturas de Tesorería de los proveedores de `rrhh.ett_proveedores` (vista `rrhh.v_ett_facturas`), sin IVA.
Los datos personales y de nóminas no se guardan en este repositorio.

## Stock de AX

En Planificador de compras > Proveedores, el recuadro «Stock de AX» muestra la fecha del último fichero cargado.
Con «Cargar fichero de stock» se sube el listado de AX (hoja INVENTSUM). El stock de cada artículo es el
«Disponible real» (físico - reservado - pedido de venta), sumando almacenes, buscado por la clave artículo + acabado
(SEARCHKEY2). Si un artículo no tiene clave en el fichero, se usa su stock manual.

## Artículos a extinguir

Se marcan en la ficha del artículo («A extinguir: no se vuelve a comprar»). Aparecen al final de cada proveedor,
sin sugerencias de pedido ni alertas, y no se les pueden añadir entradas nuevas.

## Cargas de facturas

Las facturas se cargan en `ax.facturas_compras_lineas` (de momento desde Excel).
Después de cada carga, ejecutar en el SQL Editor: `select * from maestros.actualizar_desde_facturas();`
para dar de alta proveedores y artículos nuevos y actualizar los precios de compra.

## Publicación

La app se publica con **GitHub Pages** desde la rama `main` (carpeta raíz): https://b10juan.github.io/app-b10/
Cada cambio que llega a `main` se publica solo en uno o dos minutos. El repositorio es público: no subas nunca
datos de la empresa, contraseñas ni la clave secreta de Supabase. Los datos están protegidos por el inicio de
sesión y las reglas RLS de Supabase.

## Finanzas · Presupuestos (v0.21.0)

Módulo `presupuestos` (migración 34, esquema `finanzas`, que hay que añadir a Settings > Data API > Exposed schemas).
Presupuestos con nombre agrupados por año; cada año tiene una **Base** y los demás se crean copiándola (u otro
presupuesto). Uno por año puede ser el **oficial**. Formato analítico; en esta versión, los **fijos**:
- **Coste de estructura** (M.O.E + M.O.I): una línea por persona, cargada de su última nómina sin incidencias
  (bruto + prorrata paga de verano, SS empresa). Coste = (bruto × (1 + % incremento) + SS) × meses; SS con el tipo de la
  nómina, o fija si cotiza por el tope. El bruto se puede escribir a mano. El detalle por persona solo lo ven quienes
  tienen también el permiso «rrhh».
- **Gastos de explotación** (62x): base anual por cuenta × (1 + % IPC del presupuesto o de la cuenta), o importe a mano;
  detalle opcional por proveedor/concepto, que puede ser la base de la cuenta.
La base de la hoja «62» se carga con el script `34b_base_gastos_hoja62.sql` (son datos: no se sube al repositorio).

### Real de años anteriores (v0.21.1)
En Gastos de explotación se compara cada cuenta con el gasto real de los dos años anteriores al del presupuesto
(tabla `finanzas.real_gastos`, migración 35): año N-2 completo y N-2 / N-1 de enero al mes elegido, con la variación.
Pulsando un importe real se ve por meses y por proveedor. Las cuentas con detalle por proveedor comparan cada proveedor
de contabilidad con las líneas del presupuesto. Las cuentas con gasto real que no están en el presupuesto salen al final
de su grupo para añadirlas. Origen: hoja «Combinar1» de «Cierre AAAA.xlsx» (columna «Importe PyG», sin el asiento de
cierre del ejercicio); comisiones, transportes de ventas y promociones no se muestran (son gastos variables).

### Resumen analítico frente al cierre (v0.22.0)
El Resumen analítico compara el presupuesto del año N con el cierre del año N-2 (tabla `finanzas.real_pyg`,
migración 36: cuenta de resultados analítica por cuenta y mes de la hoja «Combinar1» de «Cierre AAAA.xlsx», agrupación
TABLA ESTRUCTURAS G1/G2, sin el asiento de cierre), con la diferencia en valor y en %. Pulsando un importe del cierre se
ve por cuenta y por mes. Debajo, el resto de la cuenta analítica real (EBITDA, amortizaciones, financieros,
extraordinarios, impuesto y resultado) a la espera de presupuestarlo.

### v0.23.0
Personal de estructura (antes «Coste de estructura»): plegable por sección y departamento, totales de bruto, SS y coste,
cabecera fija; los encargados de sección no se cargan (se presupuestan en M.O.D). Gastos de explotación: plegable por
grupos de 3 dígitos, base anual o «mes × 12» (migración 37: `base_tipo`, `base_mes`), sin la columna del año N-2
completo, nombre de cuenta de contabilidad (no editable) y, al pulsar la cuenta, el detalle por meses, proveedores y
asientos (tabla `finanzas.real_apuntes`). Cabecera del presupuesto con los porcentajes junto al título.

### v0.23.1
Gastos de explotación: sin comparación con el año N-2; solo el real del año N-1 (enero al mes elegido). El importe real,
la cuenta y la descripción abren el desglose del año N-1 por meses, proveedores y asientos. El detalle por proveedor
compara las líneas del presupuesto con el real N-1.

### v0.23.2
Resumen analítico sin la comparación con el cierre N-2 (columnas Cierre, Dif. y Dif. %). La etiqueta «Base del año» se
alinea abajo con las casillas de porcentajes.

### v0.24.0
Personal de estructura: coste de cada persona por meses. Al pulsar una persona se ve el coste empresa de los 12 meses del
presupuesto (el calculado, que se puede cambiar mes a mes, p. ej. una baja) y su coste real del año anterior por meses
desde las nóminas (bruto, IT, SS empresa, paga extra, indemnización y coste total). Migración 38: `importes_mes`
(12 importes; vacío = el calculado) y vistas `v_pto_personas` / `v_pto_personas_totales` con el coste anual por meses.

### v0.24.1
Gastos de explotación: sin los botones de desplegar/plegar ni el selector de meses; el real del año N-1 toma todo lo
contabilizado en el fichero del cierre. «Añadir cuenta» pasa debajo de la tabla. Cabeceras de la tabla en una sola línea.

### v0.25.0
Presupuestos: pestaña **Ventas**. Importe anual repartido por meses según los días laborables de cada mes (editables) y
reparto por unidad de negocio en % con sublíneas (la línea con el % vacío se lleva el resto). El resumen analítico
muestra las ventas y su reparto. Migración 39: `pto_ventas`, `pto_ventas_uen` y copia de las ventas al copiar un
presupuesto.

### v0.25.1
Grupos y subgrupos desplegables (▾ / ▸) en el resumen analítico y en las unidades de negocio de Ventas.
Resumen: «Otros: comisiones, transporte y promociones» pasa a **Costes de ventas** (E. Coste de Ventas de la analítica),
desglosado en Comisiones, Promociones y Transportes de ventas con sus cuentas contables (las que tienen gasto en los
ficheros de cierre de los dos años anteriores). Ventas: columnas más anchas.

## Comercial · Rappels de clientes

Módulo `rappels` (carpeta Comercial, ruta `#rappels`, migración 40). Una **ficha** por grupo o cliente (`comercial.rappel_fichas`) con:
cómo se identifican sus facturas (SHOPGROUPID o código de cliente), % de rappel (informativo), periodicidad y condiciones;
**reglas** (`rappel_reglas`) sobre Producto, ITEMNAME o Familia (es igual a / contiene / empieza por) con efecto «computa pero no devenga»
o «no computa»; **líneas del informe** (`rappel_lineas`, p. ej. asociados) con sus clientes de AX (`rappel_clientes`, marca propia opcional) y
**columnas del informe** (computa, devenga, computa sin devengo o marca propia). Abajo, el detalle del mes o del acumulado
(línea › cliente › producto › factura, desplegable), avisos (clientes sin línea, líneas en las que el % de AX contradice la ficha, líneas excluidas)
y «Exportar a Excel» (informe con totales en fórmulas, detalle de facturas y condiciones).
Datos: líneas de factura de venta en `ax.facturas_venta_lineas`, hoja «AC.Facturas» de b10_lineas_de_factura_anual_AAAA; se suben con
«Actualizar facturas con Excel» y sustituyen las de ese año. Importe = LINEAMOUNTsinDPP. Ficha inicial: Ibergroup (no devengan PS-ICT, PS-SSZ, PS-RAM;
Manau Diva = marca propia de Manau).
v0.27.0 (migración 41): las condiciones se guardan **por año** (una ficha por grupo o cliente y año; «Copiar a AAAA+1» o crear las del año
copiando las de otro con `comercial.copiar_ficha_rappel`). Rappel por **asociado** en cada línea del informe: % sobre lo que devenga y mínimo de venta
anual (se compara con lo que computa en el año hasta el mes elegido). Columnas nuevas: rappel del asociado y rappel del grupo. Ficha Gamma 2025
(7 % grupo; 3 % a 7 asociados, mínimo por definir; Quo computa pero no devenga).
v0.28.0 (migración 42): del Excel solo se toma la facturación; el rappel lo marca la ficha (se quita el aviso del % de AX). **Escalado** del rappel
del grupo por volumen (el % del escalón alcanzado se aplica a todo lo que devenga) y **volumen previsto** del año para provisionar; **condiciones
generales** de asociados (escalado para todas las líneas que lleguen); **condiciones particulares** por cliente (% adicional sobre la facturación de
todos o de unos productos: Producto, ITEMNAME, Familia o UEN). Exportación «por cliente» (con NIF) o «con facturas» (factura, fecha, artículo,
cantidad, precio unitario y dto. debajo de cada cliente, filas agrupadas).

v0.28.1: los clientes con el SHOPGROUPID del grupo que no estén en ninguna línea entran solos, con línea propia («añadido solo»).

v0.28.2: los textos explicativos de la ficha (condiciones del acuerdo, escalados, reglas, líneas, particulares y detalle) quedan plegados tras una «i»; al pulsarla se despliegan.

v0.28.3: ficha más compacta: datos, rappel del grupo y condiciones generales en una sola fila; columnas del informe en una o dos líneas.

v0.28.4: una sola exportación con el formato «Listado_clientes»: hoja «Informe resumido» (cliente, NIF, columnas de la ficha y total) y hoja «Detalle por cliente» (cada cliente con sus líneas de factura debajo, agrupadas y plegables, con subtotales y total). Usa ExcelJS (cdnjs) para los formatos. El rappel de asociados llega también al cliente, producto y factura.

v0.33.2 (migración 51): «Nueva ficha» abre un cuadro para elegir el grupo de la lista de SHOPGROUPID que hay en las facturas del año y del anterior (con clientes y facturación; los que ya tienen condiciones ese año salen desactivados). Al editar la ficha, el grupo también se elige en un desplegable (`comercial.rappel_grupos`).

## Finanzas · Cierres mensuales (v0.31.0, con PGC y reglas de cuentas)

Réplica del Power BI «B10 Financiero» a partir de los asientos de la hoja «Combinar1» de «Cierre AAAA.xlsx».
Migración **48_finanzas_cierres.sql** (permiso `cierres`). Los datos se suben desde el propio módulo («Actualizar datos»):
cada carga sustituye el año entero (`finanzas.cierre_apuntes`, `cierre_cuentas`, `cierre_cargas`; vistas `v_cierre_saldos` y `v_cierre_apuntes`).
Se descarta el asiento «Cierre del ejercicio». Venta del inmueble: asientos con cuentas 771/671, textos «venta … inmueble / nave»,
las facturas que esos asientos citan y la columna «Asiento vta inmueble» si existe. Pestañas: Cuenta de resultados (mensual o
comparativa N-1, con o sin la venta del inmueble), Balance, Fondo de maniobra y NOF, Capex, Deuda y financieros.
Lógica de lectura y cálculo en `js/modulos/cierres_calc.js`; balance y pérdidas y ganancias según el PGC (modelo normal, por número de cuenta y signo) en `js/modulos/cierres_pgc.js` (ambos sin dependencias del navegador).
Reglas de cuentas (`finanzas.cierre_reglas`): «mover» (000000001 → 768000000) y «tratar como» (692000006 como 629200006); al cargar, las cuentas sin estructura se proponen agrupar con la más parecida.
v0.79.5 (21/12/2026, migración 85 = la «80_demanda_estado_resumen» del 18/12, renumerada porque el 80 ya era otra): Análisis de
la demanda › Inicio: cuadros de clientes nuevos y recuperados, tabla de todos los clientes con compra (ordenable, % y % acumulado),
etiquetas de clientes pulsables y cuadros de crecen/caen a la misma altura.
v0.72.2 (18/12/2026, sin migraciones): Análisis de la demanda: se quita el filtro «Delegado» (el de AX); en la cabecera agente,
grupo de cliente, país, delegado APP, zona comercial, UEN, familia, producto y cliente; provincias en «Más filtros». Ranking por
delegados APP (suma de sus agentes) y columna «Delegado APP» en estado de clientes, clientes nuevos/recuperados y perdidos.
v0.91.0 (29/12/2026, migración 104): Maestro datos › «Gestión de agentes» (antes «Códigos de agente»): pasar códigos o agentes enteros a otro
agente, a una agrupación nueva o a «Sin agente», y ver y reasignar sus clientes. `comercial.agentes_mover()` y `agentes_clientes()`.
v0.91.1 (29/12/2026): Presupuesto de ventas, «N clientes» en cada agente y grupo: todos sus clientes con su demanda y su código de agente de AX.
v0.92.1 (29/12/2026): presupuesto de ventas, los grupos sin definir van en «Grupos pendientes de decidir» y no en los agentes (nivel `pend`, solo en pantalla).
v0.92.0 (29/12/2026, migración 105): «Resto de grupos» en el maestro (`grupos_comerciales.modo = 'resto'`) y en el presupuesto de ventas (una línea por
delegado, nivel `resto_grupos`, clave = delegado).
v0.88.0 (23/12/2026, migración 97): módulo **Presupuesto de ventas** (`presupuesto_ventas`, `#objetivos-ventas`,
`js/modulos/presupuesto_ventas.js`). Objetivos de demanda por delegado, grupo o agente y cliente. Tablas `comercial.pv_*`; `pv_datos(id)` da
todo lo de un presupuesto (si está aprobado, con la demanda y la estructura guardadas al aprobar) y `pv_meses` la evolución mensual, que se
pinta con `ventanaMeses` de demanda.js. Los cálculos están en `calcular()`. Si se repite la 96, hay que repetir la 97.
v0.87.0 (23/12/2026, migración 96): Maestro datos › pestaña «Estructura comercial» (`js/modulos/maestro_estructura.js`), base del
presupuesto de ventas; sustituye a la pestaña «Delegados». Grupos (se presupuestan por grupo o por agentes, y su delegado), agentes
(delegado, bajas y altas que no están en AX) y clientes (agente puesto a mano, que manda sobre el de AX). Tablas `comercial.grupos_comerciales`,
`agentes_estado` y `clientes_agente_manual`; `comercial.estructura_comercial(anio)` devuelve todo. La vista `clientes_agente_g` tiene en
cuenta el agente a mano (si se vuelve a ejecutar la 72, hay que repetir la 96). La pestaña «Agentes» se llama ahora «Códigos de agente».
v0.68.0 (16/12/2026, migración 72): Maestro datos › pestaña «Agentes» (`js/modulos/maestro_agentes.js`). Los códigos de agente de AX
de una misma persona se analizan como uno en la demanda: por defecto, los de igual nombre (NAME_SalesGroup); a mano en
`comercial.agentes_grupos` («Agrupar con»). Vista `comercial.clientes_agente_g` y `comercial.agentes_lista()`; la migración cambia las
funciones de la demanda que leían `ax.clientes_agente` para que lean la vista (si se vuelve a ejecutar la 69 o la 70, hay que repetir la 72).
v0.67.0 (16/12/2026, migración 71): Análisis de la demanda con dos apartados, «Comparativo N / N-1» (Inicio, Cartera, Clientes
nuevos, Recuperados) y «Comparativo años anteriores» (años cerrados: etiquetas por año, barras horizontales mes × año, acumulado en
líneas, tabla mes a mes y clientes perdidos con compras por año). Tabla resumen `comercial.demanda_mes` (pedidos sumados por año, mes,
cliente y columnas de los filtros), que rehace `comercial.demanda_mes_refrescar(anio)` al subir los pedidos (app y Subir-Demanda.ps1);
funciones `comercial.demanda_anios` y `comercial.demanda_perdidos_anios`.
v0.66.0 (16/12/2026, migraciones 69 revisada y 70): pestañas «Clientes nuevos» y «Recuperados» (`comercial.demanda_clientes_nr`);
gráfico de barras (mensual) y líneas (acumulado) en dos paneles en la ventana de comparativo, con importes al pasar el ratón.
La migración 69 define ahora `comercial._where_sin_zona` y respeta el envoltorio `_where` con la zona comercial (migraciones
65_comercial_maestro_zonas y 66_zonas_por_codigo_postal), en cualquier orden de ejecución.

## Tesorería · CRM Financiero

Módulo `bancos` (Finanzas › Tesorería, ruta `#crm-financiero`, ficha `#crm-financiero/<id>`, migración 81). Tablas `tesoreria.bco_*` (la carga inicial de contactos, IBAN y pool se ejecuta aparte: no está en el repositorio):
entidades (pool / oportunidad / descartada, con alias para asociar los préstamos de Financiación), contactos (con fecha de revisión),
cuentas (IBAN; nunca claves de banca online), productos (límite, sublímites, vencimiento, condiciones y cuentas contables cuyo saldo en
Cierres es lo dispuesto), seguimiento (conversaciones), tareas y oportunidades. Al abrir el módulo, `tesoreria.bco_renovaciones()` crea una
tarea de renovación 90 días antes de cada vencimiento. WhatsApp (wa.me), Llamar (tel:) y Email (mailto:) apuntan la conversación y abren
el resumen, que se puede dictar (reconocimiento de voz del navegador). Calendario con descarga .ics.
Aviso diario por email: Edge Function `supabase/functions/bco-avisos` (Office 365 vía Microsoft Graph) y tarea programada (migración 82).

## Comercial · Análisis facturación (v0.94.0, 01/01/2027)

Módulo `facturacion` (ruta `#facturacion`, `js/modulos/facturacion.js`, migración 106). Comparativo N / N-1 con `ax.facturas_venta_lineas`
(las facturas que se suben desde Rappels), importe LINEAMOUNTsinDPP (neto con todos los descuentos, incluido el pronto pago; migración 108). Vista interna `comercial.facturacion_v` (cliente principal, agente y Delegado APP
de hoy, UEN «Muebles» = «Aseo») y funciones `fact_info`, `fact_opciones`, `fact_serie`, `fact_estado_clientes` y `fact_inicio`. Usa
`graficoComparativo` y `tablaCierres` de demanda.js. Clientes nuevos, recuperados y que dejan de facturar: hechos pero ocultos y sin calcular (`CLIENTES_NR` en facturacion.js). Si se vuelve a crear `clientes_agente_g` con otras columnas, repetir la 106.

v0.94.1 (01/01/2027, sin migraciones): Análisis facturación con los gráficos en azul (`.fac` en estilos.css) para distinguirlos de la demanda.

v0.94.2 (01/01/2027, sin migraciones): Análisis facturación sin las tarjetas «En riesgo» e «Inactivo» (`ESTADO_CLIENTES` en facturacion.js). Las consultas que
pasan de 1.000 filas se piden por páginas (`PAGINADAS` en demanda.js): el estado de los clientes, el filtro Cliente y la cartera de la demanda salían cortados.

v0.95.0 (02/01/2027, migración 110): Maestro datos › **Incoterm** (`js/modulos/maestro_incoterm.js`). Reglas editables que corrigen el Incoterm de AX solo en la app
(`comercial.incoterm_reglas`, `incoterm_excepciones`, `incoterm_config`), con el efecto en euros antes de guardar, y lista de errores de las facturas nuevas. La carga de facturas
(Rappels) guarda además DLVTERM, DLVMODE, comisión, promoción y transporte: hay que volver a subir 2025 y 2026. Cálculo por línea: `comercial._incoterm_calc()`.
>
> v0.95.1 (02/01/2027, sin migraciones): aviso «Cargando datos…» con círculo en el centro de la pantalla en todas las cargas de Excel (`js/espera.js`).
> Al añadir una carga nueva: lanzarla con `conEspera(() => cargar(…))`, pasar los textos con `pasoEspera(t)` y abrir las ventanas intermedias con `sinEspera(() => dlg(…))`.
>
> v0.96.0 (02/01/2027, migración 111): **un único sitio para subir ficheros**, Administración › Actualización de datos (`js/subidas.js`). Los módulos ya no tienen botón de subida: enseñan
> `datosA("id")` (`js/datos_a.js`), «Datos a (fecha) · Actualizar ›». Lo ve quien puede editar algún módulo con fichero. Aviso en Inicio si una carga automática no entra.
> Al añadir una carga: ficha en `js/cargas.js` (con `permiso` y, si es automática, `auto`), entrada en `TIPOS` de `js/subidas.js` y `datosA("id")` en la pantalla del módulo.

v0.97.0 (02/01/2027, migración 112): Análisis facturación › **Costes de transporte** (`js/modulos/facturacion_transporte.js`). Ventas por bloque de Incoterm corregido (`fact_transporte`) y coste de las cuentas 624
de los cierres en la PyG (con periodificaciones, `x`) y real por mes de la factura (`fact_coste_transporte`, mes del texto con `_mes_texto` o del asiento citado), con la variación repartida en tipo de venta, coste de envío y desfase. Los meses sin cierre se estiman en `costes()`.

v0.97.2 (02/01/2027, sin migraciones): Costes de transporte en dos cuadros con las mismas columnas: tipología de la facturación (total de ventas arriba) y costes de transporte sobre ventas. Fuera la línea «Coste real» y el «desfase contable»: LM y BCM pueden facturar transporte de otro mes (Juan).
