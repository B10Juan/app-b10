// APP B10 · Explicación de la app: qué hace cada área, módulo y apartado.
// Es la fuente del panel «Qué hace este módulo» (pestaña con el lápiz, a la derecha de cada módulo)
// y del módulo Administración › Explicación de la app (exportación completa a Word y PDF).
//
// AL AÑADIR UN MÓDULO NUEVO: añadir aquí su ficha en el área que toque, con las rutas (#…) que abre.
//   rutas: lista de rutas; «prefijo*» vale para todas las que empiezan así (p. ej. "prov-*").
//   origen: fichero o tabla de donde salen los datos («Se introducen en la propia app.» si no hay fichero).
//   resumen: una o dos frases. apartados: [{ t:"Nombre del apartado", d:"qué permite hacer" }].
//   pronto:true si todavía no está construido.
// Explicación de la app avisa de los módulos del menú que no tienen ficha.

export const AYUDA_FECHA = "20/12/2026";

export const AREAS = [
  { id:"plan", titulo:"Plan Estratégico",
    intro:"Seguimiento del plan estratégico de B10.",
    modulos:[
      { id:"plan", titulo:"Plan Estratégico", rutas:["plan"],
        origen:"Se introducen en la propia app.",
        resumen:"Nos permite seguir el plan de acción del plan estratégico: qué hay que hacer, quién lo hace y cómo va.",
        apartados:[
          { t:"Estructura del plan", d:"Líneas estratégicas, acciones clave, actividades y tareas, cada una con su responsable." },
          { t:"Seguimiento", d:"Estado de cada acción y tarea, con calendario y cronograma para ver qué va en plazo y qué va con retraso." },
        ]},
    ]},

  { id:"operaciones", titulo:"Operaciones",
    intro:"Compras a proveedores y planificación de las compras de importación.",
    modulos:[
      { id:"compras", titulo:"Facturas Proveed.", rutas:["compras","compras-ref"],
        origen:"Fichero Lineas_facturas_compras de AX (hoja «Datos»).",
        resumen:"Análisis de las facturas de compra a proveedores.",
        apartados:[
          { t:"Análisis por proveedor", d:"Nos permite ver la evolución de los consumos de cada proveedor por referencia." },
          { t:"Análisis por referencia", d:"Nos permite ver a quién hemos comprado una referencia y qué cantidad, con el detalle hasta las facturas." },
          { t:"Actualización", d:"Se actualiza subiendo el fichero Lineas_facturas_compras de AX con «Actualizar con Excel». La pantalla indica la fecha del fichero cargado." },
        ]},
      { id:"planificador", titulo:"Planificador de compras", rutas:["proveedores","planificador","prov-*"],
        origen:"Stock: fichero de stock de AX (hoja «INVENTSUM»). Precios: última factura de compra (Facturas Proveed.). Venta estimada, pedidos y datos de cada artículo: se introducen en la propia app.",
        resumen:"Planificación de las compras de importación a partir de la venta estimada.",
        apartados:[
          { t:"Consulta por referencia", d:"Buscamos una referencia y nos dice qué proveedor o proveedores la traen." },
          { t:"Consulta por proveedor", d:"Para planificar las entradas. Parte de la venta estimada y tiene en cuenta los plazos de entrega, las unidades por pallet y el stock de seguridad. La entrada se cuenta una semana después de la llegada a puerto, que es lo que tarda el despacho del contenedor." },
        ]},
      { id:"stock", titulo:"Evolución del stock", rutas:["stock"],
        origen:"Fichero de stock de AX (hoja «INVENTSUM») y pedidos del Planificador de compras.",
        resumen:"Vista rápida del stock previsto por proveedor y semana.",
        apartados:[
          { t:"Semáforo por proveedor", d:"Para cada proveedor nos permite ver de un vistazo si hay ruptura (en rojo) o si estamos bajo mínimos (en amarillo) en algún artículo y hay que revisar si hacer un pedido." },
        ]},
      { id:"pagos", titulo:"Previsión de pagos import.", rutas:["pagos"],
        origen:"Pedidos del Planificador de compras y forma de pago de cada proveedor, introducida en la propia app.",
        resumen:"Pagos de importación que vienen según los pedidos planificados.",
        apartados:[
          { t:"Necesidad de financiación", d:"Nos permite ver qué líneas de financiación vamos a necesitar según la planificación de compras y la forma de pago de cada proveedor (adelantado, a la carga, 15 días antes de ETA…)." },
        ]},
    ]},

  { id:"finanzas", titulo:"Finanzas",
    intro:"Tesorería, cierres contables, presupuestos y márgenes.",
    modulos:[
      { id:"tesoreria_prov", seccion:"Tesorería", titulo:"Pagos a proveedores", rutas:["tesoreria-proveedores"],
        origen:"Fichero b10_transacciones_proveedores_abiertas_v1.xlsx de AX (hoja «VENDTRANSOPEN»): solo partidas con vencimiento entre el 01/01/2025 y el 31/12/2049; si el vencimiento es 01/01/1900, se usa la fecha de la transacción.",
        resumen:"Facturas de proveedores pendientes de pago.",
        apartados:[
          { t:"Pendiente por proveedor y vencimiento", d:"Importes pendientes por proveedor y mes de vencimiento, separando lo vencido de lo que vence más adelante, con la forma de pago y el detalle de cada factura." },
          { t:"Actualización", d:"Se actualiza subiendo el Excel de tesorería." },
        ]},
      { id:"tesoreria_cli", seccion:"Tesorería", titulo:"Cobros de clientes", rutas:["tesoreria-clientes"],
        origen:"Fichero de transacciones abiertas de clientes de AX, b10_transacciones_clientes_abiertas (hoja «CustTransOpen»). Las gestiones de cobro se introducen en la propia app.",
        resumen:"Facturas de clientes pendientes de cobro y seguimiento de la gestión de cobro.",
        apartados:[
          { t:"Pendiente de cobro", d:"Importes pendientes por mercado, sistema de cobro y cliente, separados en vencidos y no vencidos por mes. Se filtra por estado (General, Remesa, Impago, Cartera, Dotación). También muestra el riesgo en remesas no vencidas." },
          { t:"Ficha del cliente", d:"Facturas pendientes con su saldo acumulado y exportación del extracto a Excel." },
          { t:"Gestión del cobro", d:"Se apuntan las gestiones (llamada, email, burofax, promesa de pago…) y la próxima acción con su fecha. La app avisa de las que tocan hoy o van con retraso." },
          { t:"Actualización", d:"Se actualiza subiendo el Excel de transacciones abiertas de clientes de AX." },
        ]},
      { id:"financiacion", seccion:"Tesorería", titulo:"Financiación", rutas:["financiacion"],
        origen:"Cuadros de amortización de los bancos (se suben en Excel), la deuda clasificada de los cierres (Circulante, Préstamos, Deudas con socios) y, para el pool, las líneas del CRM Financiero.",
        resumen:"Préstamos y leasing con sus cuadros de amortización, cuadrados con la deuda de los cierres, y líneas de circulante con su coste. Es la base de los gastos financieros del balance previsional.",
        apartados:[
          { t:"Pool", d:"Por entidad: el capital pendiente de los préstamos y las líneas de circulante por tipo (Dto pg y Sepa, Comex, Confirming $, Pagos nacionales, Impuestos, Póliza), con el vencimiento más próximo debajo, su total y el peso de cada banco en el endeudamiento. Las líneas salen del CRM Financiero (los multiproductos, repartidos en sus sublímites). Se filtra por entidades y líneas y se ve el límite o lo dispuesto según Cierres. Al pinchar en un importe de circulante sale la información de la línea (límite, dispuesto, vencimiento, condiciones); al pinchar en una entidad, sus préstamos, y en un préstamo, sus pagos por año, su último vencimiento y su cuadro de amortización." },
          { t:"Préstamos y leasing", d:"Al pinchar en una operación se abre su cuadro de amortización (el lápiz edita sus datos). Por operación: tipo (escrito o deducido del cuadro), capital pendiente según el cuadro frente al saldo contable de sus cuentas (en rojo si no cuadra), capital e intereses del año siguiente y vencimiento. Desplegando, el cuadro completo con cuotas e intereses. Abajo, la deuda contable que no tiene cuadro." },
          { t:"Subir cuadros", d:"Excel con bloques «Vencimiento · Amort. capital · Capital pendiente» (como el del pool bancario) o tabla «Fecha · Capital · Intereses · Pendiente». Cada cuadro se carga como versión nueva: manda desde su primera fecha y lo anterior se conserva." },
          { t:"Cuadro Amortización Préstamos", d:"Capital e intereses pendientes por año, agrupados por banco. Al pinchar en un banco salen sus préstamos con sus cuentas contables, y al pinchar en un préstamo, su cuadro de amortización (si el banco tiene un solo préstamo, se abre directamente)." },
          { t:"Informe del pool (PPT)", d:"Pide el mes y descarga un PowerPoint con portada y dos diapositivas: riesgos actuales del pool (límite, riesgo y disponible por banco y línea, con totales por banco) y detalle de los préstamos por cuenta contable (apertura, ejercicio y total). El riesgo y los saldos salen del cierre de ese mes; los límites, del CRM Financiero." },
          { t:"Circulante", d:"Líneas de circulante agrupadas por tipo (se despliegan y agrupan) con saldo, saldo medio, límite, % dispuesto y disponible, y el total abajo. El límite es el de la línea del CRM Financiero que tiene la cuenta: al pincharlo se cambia el límite o el contrato (vencimiento, condiciones…) y se guarda en el CRM. Al pinchar en una cuenta se puede llevar a otra agrupación. Al pinchar en el gasto financiero sale su detalle por meses y cuentas 66x. Coste sugerido (gasto anualizado / saldo medio) y coste aplicado, que es el que usará la previsión." },
        ]},
      { id:"bancos", seccion:"Tesorería", titulo:"CRM Financiero", rutas:["crm-financiero","crm-financiero/*"],
        origen:"Se introducen en la propia app (carga inicial: Maestro de Bancos y pool bancario a 30/09/2026). Lo dispuesto sale de los cierres (fichero «Cierre AAAA.xlsx») y los préstamos, de Financiación.",
        resumen:"Nos permite llevar la relación con los bancos: qué tenemos con cada uno, cuándo vence, con quién hablamos, qué acordamos y cuál es la siguiente actuación, además de las negociaciones con entidades nuevas.",
        apartados:[
          { t:"Panel", d:"Límite de circulante del pool, dispuesto según Cierres, lo que vence en 90 días, préstamos pendientes y tareas atrasadas. Cuadro del pool por producto y entidad (el multiproducto se despliega en sus sublíneas) con el vencimiento de cada línea (rojo a menos de 30 días, ámbar a menos de 90) y el peso de cada banco. Vencimientos de los próximos 180 días y tareas de los próximos 14." },
          { t:"Entidades", d:"Una tarjeta por banco (pool, en negociación o descartado) con su límite, próximo vencimiento, contacto principal, última conversación y próxima tarea." },
          { t:"Ficha de la entidad", d:"Contactos (con fecha de revisión y botones de WhatsApp, llamada y email), cuentas, productos con sus condiciones y vencimientos (los sublímites se despliegan; su límite puede ser fijo, igual a lo dispuesto o el resto del multiproducto; el dispuesto sale en rojo si supera el límite), préstamos y leasing de Financiación, oportunidades, tareas y conversaciones." },
          { t:"Seguimiento", d:"Todas las conversaciones con resumen y acuerdos, filtrables por entidad y canal. Al pulsar WhatsApp, Llamar o Email se apunta sola y se completa el resumen, que se puede dictar por voz. La siguiente actuación crea una tarea." },
          { t:"Calendario", d:"Vista mensual de vencimientos, tareas y conversaciones, con la lista de tareas pendientes y descarga al calendario de Outlook (.ics). 90 días antes de cada vencimiento se crea sola una tarea de renovación." },
          { t:"Oportunidades", d:"Negociaciones por fases (contacto, documentación, análisis de riesgos, oferta, firmada, descartada) con producto, importe, condiciones ofrecidas y siguiente paso. Al firmar, la entidad puede pasar al pool." },
          { t:"Avisos por email", d:"Un correo cada mañana, solo si hay algo pendiente, al correo que se elige en Ajustes." },
        ]},
      { id:"presupuestos", seccion:"Presupuestos", titulo:"Presupuestos", rutas:["presupuesto*"],
        origen:"Se introducen en la propia app. El real de cada año sale del fichero «Cierre AAAA.xlsx» (hoja «Combinar1») y la base inicial de los gastos 62x, de la hoja 62. El balance de partida, del último cierre cargado; los préstamos, de Financiación; los límites del pool, del CRM Financiero.",
        resumen:"Nos permite crear varios presupuestos con nombre para cada año, partiendo de una base y cambiando partidas. Uno se marca como oficial.",
        apartados:[
          { t:"Resumen analítico", d:"El presupuesto por meses con la misma estructura que la cuenta analítica de Cierres, para poder compararlo con el real." },
          { t:"Ventas", d:"Venta anual repartida por UEN y por meses según los días." },
          { t:"Gastos variables", d:"Consumos, MOD, transportes, comisiones y promociones como % sobre las ventas, con la posibilidad de cambiarlo mes a mes." },
          { t:"Personal de estructura", d:"Coste de cada persona por meses, con el real del año anterior como referencia." },
          { t:"Gastos de explotación", d:"Cuentas 62x con su reparto mensual (constante, personalizado o como el año anterior)." },
          { t:"Amortizaciones y extraordinarios", d:"La amortización anual se reparte en doce meses. Los extraordinarios, por importe anual en cada cuenta contable del grupo K (con el real de los dos años anteriores como referencia; se reparte en doce meses) y, además, a mano mes a mes." },
          { t:"Balance y tesorería", d:"Parte del balance del último cierre del año anterior (Finanzas › Cierres; el resultado pasa a reservas) o, si se elige en «Balance de partida», del balance previsto a 31/12 de un rolling forecast de Cierres internos (sobre presupuesto o con datos actuales) y lo mueve mes a mes con la cuenta de resultados del presupuesto y unas hipótesis sugeridas con el real del año anterior: rappels, % de ventas y de compras con IVA, días de cobro, de pago y de existencias, personal pagado el mes siguiente, tesorería mínima, coste del circulante, impuesto y capex por líneas (una por inversión o proyecto, con su nota; al presupuesto pasa el total). Existencias a fin de mes con los días, o escribiendo un % sobre la cifra de negocio del año o un importe, para todos los meses o mes a mes (manda lo último). Los préstamos siguen sus cuadros (Financiación) y las líneas de circulante cuadran la tesorería; se avisa si superan el límite del pool (CRM Financiero). Vistas: balance según el PGC, tesorería mensual, EOAF y ratios (fondo de maniobra, NOF, liquidez, días, DFN, DFN/EBITDA, autonomía y endeudamiento). Los gastos financieros (J) y el impuesto (L) pasan a la cuenta de resultados, y con el % de rappels la cifra de negocio se desglosa en ventas brutas y rappels. Pinchando en cualquier importe se ve el cálculo con sus cifras. El saldo de apertura de cada cuenta se puede cambiar a mano en la vista Balance (para estimar el 31/12 mientras no esté cerrado diciembre), con botón para cuadrar contra tesorería y para volver al cierre; los ratios de días salen con la misma base que las hipótesis." },
          { t:"Exportar a Excel", d:"Pregunta qué pestañas exportar (todas o las que elijas, incluidas las vistas de Balance y tesorería) y las junta en un mismo libro, una hoja por tabla." },
          { t:"Comparar", d:"Marcando dos o más presupuestos en la lista. Pestaña «Importes»: la cuenta de resultados analítica de cada uno, desplegable hasta la cuenta y la persona, con la diferencia frente al primero. Pestaña «Diferencias»: cada dato escrito que no es igual (parámetros, % y meses, personas, cuentas y su detalle por proveedor, extraordinarios), para detectar cambios hechos en uno y no en otro. Pulsando una cifra se abre ese presupuesto en una pestaña nueva, en esa partida, para modificarla." },
        ]},
      { id:"proyecciones", seccion:"Presupuestos", titulo:"Proyecciones", rutas:["proyecci*"],
        origen:"Se introducen en la propia app partiendo de uno de los presupuestos (año base).",
        resumen:"Proyecta la cuenta de resultados analítica a varios años: por partida y año se escribe un % o un importe y se ve cómo evolucionan los márgenes y el EBITDA. Se pueden tener varios escenarios.",
        apartados:[
          { t:"Escenarios", d:"Lista agrupada por año base con ventas, márgenes y EBITDA del año elegido; uno es el escenario base (con el que se comparan los demás) y uno puede ser el oficial. Se pueden duplicar y comparar." },
          { t:"Cambiar el presupuesto base", d:"Desde «Nombre, base y años»: se recalcula todo con las mismas hipótesis sobre las cifras del nuevo presupuesto." },
          { t:"Hipótesis", d:"Por cada año, % de incremento sobre el año anterior (o % sobre ventas en consumos, M.O.D y costes de ventas) o importe anual; manda lo último que se escribe. Se puede escribir en un grupo o bajar hasta la cuenta." },
          { t:"Distribución mensual", d:"Cada año se abre por meses. Si se cambia un mes, el anual pasa a ser la suma; si después se cambia el anual, se reparte con el mismo peso por mes." },
          { t:"Evolución anual", d:"Solo lectura: importe, % sobre ventas y variación en % y en euros con el año anterior, eligiendo qué años y qué datos ver." },
        ]},
      { id:"cierres", seccion:"Cierres", titulo:"Cierres internos", rutas:["cierres"],
        origen:"Fichero «Cierre AAAA.xlsx» de cada año (hoja «Combinar1»).",
        resumen:"Réplica del Power BI financiero a partir de los asientos contables del fichero de cierre.",
        apartados:[
          { t:"Cuenta de resultados analítica", d:"Resultado por grupos y subgrupos, mes a mes, con un botón para incluir o quitar la venta del inmueble." },
          { t:"Rolling forecast", d:"Cuenta de resultados del año con el real hasta el mes elegido (por defecto, el último cerrado) y la previsión de los meses que faltan, comparada con el presupuesto y con el año anterior. «Sobre presupuesto»: los meses que faltan siguen el presupuesto elegido (por defecto el oficial del año; si no, la base del año). «Con datos actuales»: ventas del presupuesto; consumos y coste de ventas en % sobre ventas, personal, otros gastos y otros ingresos con la media mensual; financieros = intereses de los préstamos según sus cuadros (Financiación) + un % mensual sobre la deuda de circulante (sin préstamos, tampoco su parte a corto plazo) por el resto, sacado de los 3 últimos meses cerrados; amortización la del último mes, extraordinarios 0 e impuesto en % sobre el resultado antes de impuestos, todo sacado del real del año (pinchando en lo sugerido se ve de dónde sale). Cada grupo se puede cambiar con un % o importe para todos los meses previstos o mes a mes; manda lo último que se pone. Origen: real de los cierres, préstamos de Finanzas › Tesorería › Financiación, Presupuestos (Resumen y, para financieros e impuesto, Balance y tesorería) y los cambios guardados en la tabla finanzas.cierre_rf. Vista «Balance y tesorería»: el balance real del último cierre se mueve hasta diciembre con esta cuenta de resultados y las mismas hipótesis que el presupuesto (días de cobro y pago, IVA, existencias —por días, % s/ cifra de negocio o importe—, capex por líneas de proyecto, tesorería mínima; los meses cerrados se ven con el real y solo se editan los que faltan), con balance (saldos a fin de cada mes y apertura + movimientos del ejercicio), tesorería, EOAF y ratios de enero a diciembre (meses cerrados con el real). El botón azul «Guardar cambios» fija el balance previsto a 31/12 de este rolling forecast: es el que se puede elegir como apertura en Presupuestos y Proyecciones, sin tener que volver a abrirlo; si después cambias hipótesis o se carga un cierre nuevo, el botón avisa de que hay cambios sin guardar." },
          { t:"Fondo de maniobra y NOF", d:"Activo y pasivo corriente, y necesidades operativas de fondos (aplicaciones y orígenes)." },
          { t:"Capex", d:"Inversiones del periodo." },
          { t:"Deuda y financieros", d:"Evolución de la deuda y de los gastos financieros." },
        ]},
      { id:"cierres_oficiales", seccion:"Cierres", titulo:"Cierres oficiales", rutas:["cierres-oficiales"],
        origen:"Fichero «Cierre AAAA.xlsx» de cada año (hoja «Combinar1»).",
        resumen:"Estados según el PGC, montados cuenta a cuenta, para presentar a terceros.",
        apartados:[
          { t:"Pérdidas y ganancias y balance (PGC)", d:"Estados oficiales del año y del mes elegido." },
          { t:"Comparativa", d:"Comparación entre años con % sobre el total y variaciones." },
          { t:"EOAF", d:"Cuadro de origen y aplicación de fondos." },
          { t:"Exportar a PDF", d:"Informe en formato de presentación a bancos, eligiendo las páginas que se incluyen." },
          { t:"Años", d:"Cada año se carga subiendo su fichero «Cierre AAAA.xlsx»." },
        ]},
      { id:"margenes", titulo:"Márgenes por producto", rutas:["margenes"],
        origen:"Fichero de márgenes B10_Margenes_Comerciales_…xlsx, versión 7 o posterior (hoja «Ventas_Coste»).",
        resumen:"Venta, coste estándar de fabricación (materiales + MOD) y margen por producto.",
        apartados:[
          { t:"Análisis detalle", d:"Para un mes o el acumulado, venta, coste y margen. Se baja en árbol por UEN › grupo › familia › producto › artículo." },
          { t:"Análisis evolución", d:"La evolución mes a mes de la venta, el coste y el margen, en euros y en %." },
        ]},
      { id:"inventario", titulo:"Inventario valorado", rutas:["inventario"],
        origen:"Excel de carga «Inventario_valorado_carga_….xlsx» (hojas Cierres, Lineas y Capas), preparado cada mes a partir de los movimientos de stock de AX (Resumen_MOV_STOCK_x_tipo_con_medidas_v200.xlsm, hojas DATOS y Costes), las facturas de compra, los acuerdos comerciales (tarifa B10IMP) y los escandallos de platos. De junio a octubre de 2026 se cargó la valoración de Javier tal cual.",
        resumen:"Valor de las existencias al cierre de cada mes y de dónde sale el coste de cada referencia.",
        apartados:[
          { t:"Resumen", d:"Grupo contable › familia de producto › referencia (ITEMID + configuración) con los meses en columnas y su peso en % sobre el total, en unidades o en valor. Se filtra por almacenes (varios a la vez), grupo, familia y criterio, se busca por referencia y se ordena pulsando la cabecera de cada columna." },
          { t:"Análisis por tipo de valoración", d:"Igual que el resumen pero con el tipo de valoración entre el grupo y la familia: Tarifa B10IMP, Facturas, Acuerdo comercial, Price ficha AX, Escandallo de platos, Lista de materiales AX (LMat), Ficheros revisión, Manual… Los criterios de Javier y los nuevos se agrupan con el mismo nombre (B10IMP-Acuerdo y Tarifa B10IMP → Tarifa B10IMP; Ult.Coste, Medio 2m y Facturas → Facturas; Price y Price ficha AX → Price ficha AX). Cuando Javier arrastra el coste del mes anterior («Coste sep-26», sin criterio…) se toma el tipo del último mes en que lo indicó; si no lo indicó antes, el primero que le da después; si nunca lo indicó, «Sin tipo identificado»." },
          { t:"Estado de los artículos", d:"Igual que el resumen con el estado comercial entre el grupo y la familia (Normal, A extinguir, Novedad…). El estado es por artículo + configuración y se guarda en un maestro propio, aparte del de AX. Al cargar el inventario, los artículos cuya descripción en AX empieza por «@» pasan a «A extinguir» (en pantalla la «@» no se muestra); si en AX se quita la «@», el estado no cambia solo y queda en «para revisar». Se cambia en la ficha de cada referencia o en bloque: «Descargar plantilla» (con los artículos de la vista o vacía), rellenar «Estado nuevo» (con * en Configuración vale para todas las del artículo) y «Subir cambios de estado»; antes de aplicar se ve el resumen y los errores." },
          { t:"Análisis de diferencias", d:"Dos cierres a elegir: unidades de cada uno con su diferencia absoluta y en %, y el valor de cada cierre con su peso en % sobre el total y su diferencia en euros y en %, por grupo, familia y referencia." },
          { t:"Provisión por depreciación", d:"Para un cierre, provisión de cada referencia según los años sin movimiento desde 2023. Se eligen los tipos de movimiento que cuentan (Ventas, Producción, Compras, Recuentos, Traspasos, Activos fijos) y el % de cada año; el % de una referencia es la suma del % de los años sin movimiento desde su último movimiento hasta el año del cierre (máximo 100 %). Los artículos en estado «Novedad» no se provisionan. Resumen por año del último movimiento (al pulsar una línea se filtra el detalle) y detalle por grupo, familia y referencia con unidades, valor, años con movimiento y provisión («Solo con provisión» deja solo las que la tienen). Con permiso de edición se puede fijar a mano el % de una referencia (queda resaltado; ↺ vuelve al calculado) o el de un grupo o familia, que se aplica a todas sus referencias visibles y cambiar su estado desde la propia tabla. Se puede guardar la provisión de cada cierre con sus parámetros. Movimientos: 2023-2025 desde los Resumen_MOV_STOCK de cada año (fijos) y 2026 con cada carga mensual; 2022 no está disponible." },
          { t:"Detalle de una referencia", d:"Al pulsar una referencia: unidades, coste unitario, valor, criterio, origen del coste y su fecha en cada cierre, y las capas aplicadas (facturas, tarifa B10IMP, acuerdo comercial, Price de la ficha de AX, escandallo)." },
          { t:"Criterios de valoración", d:"Importación: tarifa B10IMP. Nacional: B10IMP salvo factura posterior; si no, facturas de la más reciente a la más antigua y el resto a coste de reposición. Excepción: P-HID-EMB-078 (rejilla) se valora siempre a tarifa B10IMP aunque tenga facturas, porque después pasa por un proceso de pintura en otro proveedor y la factura no recoge su coste completo. Sin facturas: acuerdo comercial y, si no, Price de la ficha de AX. Stock negativo a 0. Productos fabricados (salvo platos PS-ICT estándar), semiterminados y otros: criterio de Javier (su coste unitario de octubre; si no lo tiene, el del último mes en que lo tuvo). Los materiales para construcción de moldes no forman parte del inventario (excluidos en todos los cierres)." },
        ]},

    ]},

  { id:"personas", titulo:"Personas",
    intro:"Plantilla, costes de personal, vacaciones y organización.",
    modulos:[
      { id:"rrhh", titulo:"Costes de personal", rutas:["personas-costes"],
        origen:"Fichero mensual «Imputación de costes» de nóminas (o el de la paga extra). ETT: apuntes contables de la cuenta 640400001 (fichero «Cierre AAAA.xlsx», hoja Combinar1, cargado en Cierres); personas y días, de la ficha de cada ETT en la propia app.",
        resumen:"Coste de empresa por mes, sección, puesto y persona (nómina y ETT).",
        apartados:[
          { t:"Resumen", d:"Coste total de personal del mes por sección (nómina, prorrata de pagas, Seguridad Social y ETT), con los ajustes de vacaciones, bolsa de horas y días efectivos." },
          { t:"Imputación por puestos", d:"Reparte el coste de la MOD entre los puestos de producción según las horas efectivas de cada persona." },
          { t:"Cuadre y previsión", d:"Va de la nómina al coste imputado por sección o departamento y enseña la provisión acumulada de cada ajuste, que tiene que quedar a cero a final de año. Pulsando un importe se ve cómo se ha calculado." },
          { t:"Por empleado", d:"Coste de cada trabajador, con filtros por departamento, sección y puesto, y con la opción de incluir o no las indemnizaciones y los ajustes." },
          { t:"ETT", d:"Coste del personal de ETT." },
        ]},
      { id:"vacaciones", titulo:"Vacaciones", rutas:["vacaciones"],
        origen:"Se introducen en la propia app.",
        resumen:"Gestión de las vacaciones para imputarlas bien en el coste de cada mes.",
        apartados:[
          { t:"Vacaciones", d:"Nos permite gestionar las vacaciones para poder imputar en los costes de cada mes la parte devengada y no disfrutada. Cuando se disfrutan cuentan en negativo. Para cada día se indica si son vacaciones del trabajador o de la empresa. Informe en PDF." },
          { t:"Calendario laboral", d:"Para definir cada año el calendario laboral y los festivos (Planta y Oficinas), con los días de cierre." },
        ]},
      { id:"organigrama", titulo:"Organigrama", rutas:["organigrama"],
        origen:"Se introduce en la propia app.",
        resumen:"Estructura de la empresa.",
        apartados:[
          { t:"Organigrama", d:"Dirección, apoyo a la dirección, pilares y departamentos, vistos como organigrama y exportables a PowerPoint." },
        ]},
      { id:"datos", titulo:"Introducción de datos", rutas:["datos"],
        origen:"Se introducen en la propia app.",
        resumen:"Tablas maestras de personas y puestos, y evolución de la plantilla.",
        apartados:[
          { t:"Introducción de datos", d:"Para dar de alta y de baja a las personas y registrar las incidencias del mes." },
          { t:"Evolución de la plantilla", d:"Por departamento y por trabajador: un cuadrante mensual de quién está de alta, de baja o en IT, con vistas propias que se pueden guardar." },
          { t:"Maestros", d:"Maestro de personas y maestro de puestos de trabajo." },
        ]},
    ]},

  { id:"comercial", titulo:"Comercial",
    intro:"Demanda, rappels, incidencias SAT, maestro de datos comerciales y CRM de clientes.",
    modulos:[
      { id:"demanda", titulo:"Análisis de la demanda", rutas:["demanda"],
        origen:"Fichero Diario_Demanda_Cartera de AX de cada año (hojas «AC.Pedidos» y «CarteraPendiente»).",
        resumen:"Cuadro de mando comercial de los pedidos de venta (desde 2023) frente al mismo periodo del año anterior, con el diseño del dashboard comercial de AKSIS, y cartera de pedidos pendientes de servir. Pestañas «Inicio» y «Cartera»; la de objetivos llegará más adelante. Datos: Excel Diario_Demanda_Cartera_v1 AAAA.xlsx (hojas AC.Pedidos y CarteraPendiente)",
        apartados:[
          { t:"Apartados", d:"Dos apartados arriba. «Comparativo N / N-1»: el año en curso frente al anterior, con las pestañas Inicio, Cartera, Clientes nuevos y Recuperados. «Comparativo años anteriores»: los años ya cerrados (sin el año en curso; hay pedidos desde 2023), con los mismos filtros." },
          { t:"Periodo y filtros", d:"Por defecto, mismo periodo del año anterior (del 1 de enero al último pedido cargado, frente a las mismas fechas del año anterior); también meses cerrados, mes en curso, último mes cerrado, trimestre en curso, últimos 12 meses, años anteriores completos o fechas a medida (máximo un año). Siempre frente al mismo periodo del año anterior; el mes en curso, hasta el mismo día. Filtros en la cabecera: agente, grupo de cliente, país, delegado APP (el asignado al agente en Comercial › Maestro datos › Delegados; el delegado de AX ya no se usa), zona comercial (la de la provincia de entrega del pedido, según Comercial › Maestro datos), UEN, familia, producto y cliente; provincia de envío y provincia del cliente en «Más filtros». Los mismos en los dos apartados. Al filtrar por un campo, los demás desplegables solo muestran los valores que quedan (p. ej. con Francia, solo sus agentes y provincias). En cada desplegable, «Seleccionar todo» y se pueden desmarcar los que sobren. El agente es el que tiene asignado hoy el cliente (hoja ClienteConPais) y el delegado APP, el de ese agente, para toda su historia aunque antes tuviera otro, para que la evolución sea comparable." },
          { t:"Importe o unidades", d:"Al analizar productos se puede ver en unidades pedidas (QTYORDERED): con el filtro de producto puesto aparece arriba el selector «Importe (€) / Unidades», que cambia KPIs, evolución, rankings y detalle; y en la ventana de detalle de un producto hay el mismo selector. Sin filtro de producto todo va en importe, porque sumar unidades de artículos distintos no tiene sentido." },
          { t:"KPIs", d:"Importe de pedidos (o unidades), diferencia con el año anterior, ticket medio y nº de pedidos, clientes con compra, clientes nuevos (primer pedido de su historia) y recuperados (vuelven tras más de un año sin comprar)." },
          { t:"Estado de la cartera de clientes", d:"Clientes en riesgo (más de 6 meses sin comprar), inactivos (más de 12) y perdidos (más de 2 años), contando desde su última compra, con lo que compraban al año (los 12 meses anteriores a su última compra). Pulsando cada estado se ve la lista de clientes." },
          { t:"Evolución mensual y acumulada", d:"Barras mes a mes y acumuladas desde enero del año frente al anterior, con la variación." },
          { t:"Ranking", d:"Por agentes, delegados APP (suma de sus agentes), grupos de cliente, clientes (los 15 primeros, con su estado), UEN, familias de producto (sin portes, si los hay; cada familia se despliega en sus productos) y países, con barra del periodo y marca del año anterior, diferencia y variación, y los que más crecen y más caen (los 12 primeros). Al pulsar una fila se abre su evolución mensual y acumulada frente al año anterior con el formato de los cierres contables, con opción de filtrar todo el cuadro por ella. Columnas «% s/ total» y «% año ant.»: peso de cada fila sobre el total del ranking en el periodo y en el año anterior (en familias, sin los portes)." },
          { t:"Clientes del periodo", d:"Debajo del ranking: dos cuadros iguales con los clientes nuevos y los recuperados del periodo (los 12 de más pedidos, con su agente y delegado APP; «Ver detalle» abre su pestaña) y la tabla de todos los clientes con compra en el periodo, con agente, delegado APP, tipo (nuevo o recuperado), pedidos, año anterior, diferencia, variación, % sobre el total y % acumulado; columnas ordenables, «Ver todos» y exportación a Excel. Al pulsar las etiquetas «Clientes con compra», «Clientes nuevos» o «Recuperados» se baja a su cuadro. Los cuadros de los que más crecen y más caen tienen la misma altura." },
          { t:"Clientes con varias cuentas", d:"Las cuentas de AX de un mismo cliente agrupadas en Comercial › Maestro datos › Clientes agrupados (p. ej. por cambio de CIF) se analizan como un solo cliente, con el nombre, agente y delegado APP de la cuenta más reciente: sale como «Nombre · 2 cuentas» y su detalle añade las compras de cada cuenta por año. No afecta a la pestaña Cartera." },
          { t:"Clientes nuevos y Recuperados", d:"Dos pestañas con el mismo periodo y filtros que Inicio. Clientes nuevos: su primera compra de la historia cae en el periodo (con su agente, grupo, país y fecha de la primera compra). Recuperados: compran en el periodo tras más de un año sin comprar (con la fecha de su última compra anterior, los meses que estuvieron sin comprar y lo que compraban antes en 12 meses). Listado ordenado por importe; al pulsar un cliente se abre su evolución mensual." },
          { t:"Gráfico de los comparativos", d:"En la ventana de evolución mensual (al pulsar una fila de cualquier ranking o listado), encima de las tablas: arriba, las barras de cada mes del año y del anterior; abajo, el acumulado desde enero en líneas, cada uno con su escala. Al pasar el ratón por un mes se ven los importes de los dos años y la variación." },
          { t:"Cartera", d:"Pedidos pendientes de servir (hoja CarteraPendiente), con los mismos filtros. Etiquetas: total cartera, cartera vencida (líneas con la entrega solicitada por el cliente anterior a hoy), por vencer, sin fecha de entrega, pedido más antiguo y retraso medio de la vencida. Gráfico por meses según la fecha de entrega solicitada o la fecha del pedido, cartera por grupo de cliente con su % sobre el total y el % acumulado («Ver todos» abre una ventana con todos los grupos), y tabla de clientes ordenados por cartera, por meses, con su % y % acumulado. Al pulsar un mes, un cliente, una cifra de la tabla, un grupo o una etiqueta salen debajo sus pedidos, desplegables a sus líneas." },
          { t:"Comparativo años anteriores", d:"Etiquetas con los pedidos de cada año cerrado, su variación con el anterior y los clientes con compra; barras horizontales por mes con una barra por año (del más antiguo, granate claro, al más reciente, granate oscuro); acumulado desde enero con una línea por año; tabla mes a mes con la variación de cada año frente al anterior, y la lista de clientes perdidos (más de 2 años sin comprar, mismo criterio que en N / N-1) con lo que compraron cada año, para tratar de recuperarlos. Al pasar el ratón por los gráficos se ven los importes; al pulsar un cliente, su evolución mensual del último año cerrado frente al anterior. Se calcula sobre una tabla resumen mensual (pedidos sumados por mes, cliente, producto y datos de los filtros) que se rehace al subir los pedidos." },
          { t:"Actualizar datos", d:"Subiendo el Excel Diario_Demanda_Cartera de un año se sustituyen sus pedidos y la cartera pendiente que se ve en la ficha del cliente del CRM." },
        ]},
      { id:"rappels", titulo:"Rappels de clientes", rutas:["rappels"],
        origen:"Fichero b10_lineas_de_factura_anual_AAAA (hoja «AC.Facturas»). Las condiciones de cada ficha se introducen en la propia app.",
        resumen:"Nos permite calcular y provisionar el rappel de cada grupo (Ibergroup, Gamma…) o cliente a partir de la facturación y de las condiciones de su ficha para ese año.",
        apartados:[
          { t:"Ficha de condiciones", d:"Escalado del grupo, condiciones generales de los asociados, descuentos particulares y productos que computan pero no devengan. Los clientes nuevos del grupo entran solos." },
          { t:"Cálculo y exportación", d:"Rappel del mes o acumulado, con exportación a Excel de un resumen y del detalle por factura para comunicarlo al cliente." },
        ]},
      { id:"incidencias", titulo:"Incidencias SAT", rutas:["incidencias"],
        origen:"Fichero b10_Incidencias_v200 de AX (hoja «INCIDENCIAS»): expedientes de incidencia con sus órdenes de trabajo y artículos, desde 2024.",
        resumen:"Análisis de las incidencias de clientes que gestiona el SAT (antes, Power BI «B10_Incidencias»): cuántas hay, de qué departamento, por qué motivo, de qué producto, quién las tramita y de qué clientes, frente al año anterior.",
        apartados:[
          { t:"Filtros", d:"Año, periodo (acumulado hasta un mes o solo ese mes) y filtros en cascada por departamento, motivo, solución, UEN, familia, agencia, persona que crea el expediente, grupo de cliente, cliente, delegado, estado, particular y retraso en el alta (mismo día, 1 día, 2–7 días, más de 7). Pulsando un nombre en las tablas se filtra por él, como en el Power BI." },
          { t:"Seguimiento temporal", d:"Indicadores del periodo frente al mismo periodo del año anterior (en el último mes, hasta el mismo día), gráfico mensual por departamento con la línea del año anterior, expedientes o unidades por mes y semana y departamento, y repartos por persona, departamento, motivo, solución, familia, particulares y retraso en el alta." },
          { t:"Comparativa N-1", d:"Con el diseño de Cierres: año elegido y anterior con su % sobre el total, diferencia y variación, agrupando por departamento › motivo, UEN › familia, solución, grupo de cliente › cliente, persona o agencia. En rojo, lo que empeora." },
          { t:"Producto", d:"Unidades con incidencia por UEN › familia › artículo y por departamento, y repartos por departamento, motivo, agencia de transporte y UEN." },
          { t:"Equipo SAT", d:"Por persona que crea el expediente: creados, retraso en el alta (expedientes con retraso y días medios entre el aviso del cliente por correo o teléfono y su alta en el sistema), abiertos y cerrados, particulares y solución. Expedientes abiertos hoy por antigüedad (hasta 7 días, 8–30, 31–90 y más de 90) y lista del más antiguo al más reciente." },
          { t:"Clientes", d:"Por grupo de cliente y cliente, frente al año anterior y por departamento; al elegir un cliente, sus expedientes. Enlace a la ficha del cliente del CRM." },
          { t:"Detalle de expedientes", d:"Buscador y lista de expedientes desplegables a sus órdenes de trabajo, artículos y observaciones. Exportación a Excel de todas las líneas con todos los campos." },
          { t:"Actualización", d:"«Actualizar con Excel» con el fichero b10_Incidencias_v200 (hoja INCIDENCIAS). Se comprueba antes de cargar y se sustituyen todos los datos. La ficha del cliente del CRM lee estos mismos datos." },
        ]},
      { id:"maestro_comercial", titulo:"Maestro datos", rutas:["maestro-comercial"],
        origen:"Se rellena en la propia app (o con su Excel de ida y vuelta). Nombres de provincia oficiales del INE (España) y del INSEE (Francia); ventas y CP de entrega de los pedidos del fichero Diario_Demanda_Cartera (columna DELIVERYZIPCODE, si la trae); CP del cliente del fichero RevisionFichaDeClientes (Maestro de clientes).",
        resumen:"Tablas maestras comerciales que completa el equipo y que usan los análisis. Pestañas: «Zonas comerciales», que agrupa las provincias de cada país en zonas para poder filtrar la demanda por zona, «Agentes», que agrupa los códigos de agente de AX de una misma persona, «Delegados», que asigna a cada agente su delegado APP, y «Clientes agrupados», que junta las cuentas de AX de un mismo cliente (p. ej. por cambio de CIF).",
        apartados:[
          { t:"Países y método", d:"Cada país asigna la zona de una de dos formas: por provincia (el código de provincia de AX de la dirección de entrega; así van España y Francia) o por código postal (reglas por prefijo; para países como Portugal, donde AX casi nunca trae la provincia). «Países…» muestra los países con su método y ventas, permite cambiar el método y añadir países (con aviso de los países con ventas que aún no están)." },
          { t:"Zonas por código postal", d:"Reglas «prefijo → zona», con descripción opcional (p. ej. 47 → Minho, Braga). El CP se compara sin espacios ni guiones; si encajan varias reglas, gana la de prefijo más largo, así se puede poner una regla general (4 → Norte) y afinar (47 → Minho). Se usa el CP de entrega del pedido y, si no viene, el de la ficha del cliente. La pantalla enseña las ventas de 12 meses de cada regla, de dónde sale el CP (entrega, ficha del cliente o sin CP) y los CP con ventas que no encajan en ninguna regla, agrupados por sus dos primeros caracteres, con botón para crear la regla." },
          { t:"Zonas por provincia", d:"Por país (España y Francia precargadas), cada código de provincia de AX —el de la dirección de entrega de los pedidos— con su nombre oficial y la zona comercial a la que pertenece. La zona y el nombre se escriben en la tabla (se guarda al salir de la casilla; al escribir la zona se proponen las ya usadas). Vista en lista o agrupada por zona, desplegable, con las ventas de los últimos 12 meses de cada provincia y su % sobre el país. Búsqueda y «Solo sin zona»." },
          { t:"Indicadores y avisos", d:"Provincias con y sin zona, zonas creadas y ventas de los últimos 12 meses con zona y sin zona. Aviso de los códigos de provincia que usan los pedidos y no están en el maestro (o que vienen vacíos), con sus ventas: o se añaden o hay que corregir la dirección de entrega en AX." },
          { t:"Añadir provincias y países", d:"«＋ Añadir provincia» con el código de país y de provincia de AX; un país nuevo se crea al añadir su primera provincia. Una provincia se puede quitar del maestro (sus pedidos salen como «sin zona»)." },
          { t:"Excel", d:"«Exportar a Excel» descarga dos hojas, «Zonas por provincia» (con ventas) y «Zonas por CP»; se pueden rellenar en Excel y subir con «Actualizar con Excel», que añade lo nuevo y actualiza lo existente (lo que no viene no se toca; un país nuevo se crea solo)." },
          { t:"Uso en la demanda", d:"Filtro «Zona comercial» en «Más filtros» del Análisis de la demanda: va por la dirección de entrega del pedido (provincia o código postal, según el país). «(sin zona)» reúne los pedidos de países, provincias o códigos postales sin zona asignada." },
          { t:"Agentes", d:"Un mismo agente tiene varios códigos en AX (SALESGROUP) para distinguir la comisión de cada pedido. En el Análisis de la demanda (filtro Agente, ranking por agentes, estado de clientes, clientes nuevos y recuperados, cartera) se analizan como un solo agente: por defecto se agrupan los códigos con el mismo nombre en AX (sin distinguir mayúsculas ni espacios) y, si un código debe ir con otro agente aunque se llame distinto, se indica en «Agrupar con» (vacío = por su nombre). Vista por agente (con sus códigos, clientes asignados hoy, pedidos de los últimos 12 meses y último pedido) o lista de códigos, búsqueda, «Solo agentes con varios códigos» y exportación a Excel. Lo edita quien tiene permiso de edición del Maestro datos." },
          { t:"Delegados", d:"Asigna a cada agente (agrupado como en la pestaña Agentes) el delegado que está por encima, el «Delegado APP», distinto del delegado que trae AX en los pedidos. Vista por delegado (desplegable, con sus agentes, clientes, pedidos de 12 meses y último pedido) o lista de agentes; los agentes nuevos o sin asignar aparecen en «Sin delegado APP». Para cambiar un agente de delegado se elige otro en su fila; «Delegados…» permite añadir delegados, cambiarles el nombre y quitarlos (si ya no tienen agentes). Base inicial del 18/12/2026: Devis Lombardi, Francesca Sergi y Pau Losilla con sus agentes. En el Análisis de la demanda, filtro «Delegado APP» en «Más filtros»: cuenta cada cliente con el delegado APP de su agente actual, para toda su historia." },
          { t:"Clientes agrupados", d:"Cuando un cliente cambia de CIF tiene dos cuentas en AX. Aquí se juntan para que el Análisis de la demanda las trate como un solo cliente: no sale como nuevo y como perdido a la vez y sus compras van en una línea (rankings, estados, nuevos, recuperados, perdidos, años anteriores, filtros). La cuenta principal (nombre, agente y delegado APP del grupo) es la más reciente, la de última compra más tardía. «Posibles cambios de cuenta» sugiere parejas con el mismo nombre (sin S.L., S.A., etc.) en las que una deja de comprar y la otra empieza como mucho dos años después; «Agrupar» las junta tras revisarlas. También se pueden buscar y marcar cuentas a mano, y «Quitar» devuelve una cuenta a su análisis por separado. En la demanda, el cliente sale como «Nombre · 2 cuentas» y su detalle muestra las compras de cada cuenta por año. La Cartera, el CRM, los cobros y los rappels siguen viendo cada cuenta. Datos: comercial.clientes_grupos (migración 91)." },
        ]},
      { id:"crm_clientes", seccion:"CRM de clientes", titulo:"Maestro de clientes", rutas:["crm-clientes"],
        origen:"Fichero RevisionFichaDeClientes de AX (hoja «clientes»). Municipios: tabla de códigos postales del INE. Condiciones de pago: tabla «Detalle de plazos».",
        resumen:"Maestro de clientes de AX.",
        apartados:[
          { t:"Maestro de clientes", d:"Clientes con municipio y provincia calculados a partir del código postal, condiciones de pago con su descripción y avisos de los datos que hay que corregir. Al pulsar un cliente se abre su ficha en otra pestaña." },
          { t:"Ficha del cliente", d:"Datos cliente (con contactos adicionales), análisis de consumos por UEN, familia y producto frente al año anterior y al objetivo, facturas, pendiente de cobro, cartera, acuerdos e incidencias del SAT (expedientes por año, departamento y motivo, abiertos y detalle de cada expediente, desde Incidencias SAT)." },
        ]},
      { id:"crm_plantillas", seccion:"CRM de clientes", titulo:"Plantillas clientes", rutas:["crm-plantillas"],
        origen:"PDF de los acuerdos, subidos en la propia app. Grupos y clientes: Maestro de clientes.",
        resumen:"Acuerdos firmados con grupos y clientes, en PDF.",
        apartados:[
          { t:"Acuerdos", d:"Para guardar en PDF los acuerdos firmados con un grupo o con un cliente (condiciones, rappels, tarifas, contratos), con sus fechas de vigencia. Avisa cuando un acuerdo caduca o cuando se acerca el plazo de preaviso de la renovación tácita." },
        ]},
      { id:"crm_vista_cliente", seccion:"CRM de clientes", titulo:"Vista Cliente", rutas:[], pronto:true,
        origen:"Previsto: acumulado de facturas de AX, ficha de clientes de AX, Diario_Demanda_Cartera (hoja de cartera pendiente), listado del SAT y Cobros de clientes.",
        resumen:"Ficha completa del cliente.",
        apartados:[
          { t:"Ficha", d:"Contactos, condiciones comerciales, riesgo concedido frente al riesgo actual, incidencias SAT, consumos, cartera pendiente y visitas." },
        ]},
      { id:"crm_vista_oportunidad", seccion:"CRM de clientes", titulo:"Vista Oportunidad", rutas:[], pronto:true,
        origen:"Por definir.",
        resumen:"Seguimiento de clientes potenciales.",
        apartados:[]},
    ]},

  { id:"admin", titulo:"Administración",
    intro:"Usuarios, permisos y documentación de la app.",
    modulos:[
      { id:"usuarios", titulo:"Usuarios y permisos", rutas:["usuarios"],
        origen:"Se introducen en la propia app.",
        resumen:"Alta de usuarios y permisos por módulo.",
        apartados:[
          { t:"Usuarios", d:"Altas, contraseñas temporales y bajas." },
          { t:"Permisos", d:"Sin acceso, lectura o edición en cada área, módulo y submódulo. Cada usuario solo ve lo que tiene permitido." },
        ]},
      { id:"actualizacion", titulo:"Actualización de datos", rutas:["actualizacion"],
        origen:"Registros de carga que guarda cada módulo al subir su fichero (core.cargas y, por año, los de Cierres, Márgenes y el real de Presupuestos). El catálogo de ficheros está en js/cargas.js.",
        resumen:"Lista de todos los ficheros que hay que subir a la app: nombre exacto, hoja, carpeta, módulo donde se sube y qué otros módulos los usan, con la fecha de la última carga y un semáforo de lo que toca actualizar.",
        apartados:[
          { t:"Resumen", d:"Cuántas cargas están al día, cuántas toca actualizar y cuántas están atrasadas o sin datos. Pulsando las tarjetas se ven solo las pendientes." },
          { t:"Tabla de cargas", d:"Agrupada por área (Operaciones, Finanzas, Personas, Comercial), plegable. Para cada fichero: nombre (con botón para copiarlo), hoja, módulo y botón donde se sube (con enlace), quién más lo usa, frecuencia, fecha de los datos y estado." },
          { t:"Detalle", d:"Al pulsar una carga: carpeta, avisos (por ejemplo, si el último fichero subido tiene un nombre distinto del habitual o falta el fichero del año en curso) y las últimas subidas con fecha, usuario, fichero, periodo y filas." },
          { t:"Otros ficheros", d:"Ficheros de la carpeta Datos análisis que no se suben a la app, para no confundirlos." },
        ]},
      { id:"explicacion", titulo:"Explicación de la app", rutas:["explicacion"],
        origen:"Textos de la propia app (fichero js/ayuda.js).",
        resumen:"Descripción de lo que hace cada área, módulo y apartado de la app.",
        apartados:[
          { t:"Consulta", d:"Todas las fichas de la app en una sola pantalla, agrupadas por área." },
          { t:"Exportar", d:"Descarga en Word o PDF de la explicación completa o de las áreas que se elijan." },
        ]},
    ]},
];

// Ficha del módulo que abre una ruta (o null)
const casa = (patron, r) => patron.endsWith("*") ? r.startsWith(patron.slice(0, -1)) : r === patron;
export function ayudaDeRuta(r){
  for (const a of AREAS) for (const m of a.modulos) if (m.rutas.some(p => casa(p, r))) return { area:a, modulo:m };
  return null;
}
