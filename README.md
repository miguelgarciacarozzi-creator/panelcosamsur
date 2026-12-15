# Panel de ventas CRMC

Plataforma de venta diaria con cinco paneles según el rol. Corre en **Cloudflare Workers + D1** (la misma tecnología de tu panel actual en `workers.dev`), sin servidores que mantener.

| Rol | Qué ve | Qué puede hacer |
|---|---|---|
| **Desarrollador** | Todo + pantalla *Sistema* (calidad de datos, contadores) | Todo lo del administrador, crear otros desarrolladores, «Ver como» cualquier usuario para probar |
| **Administración** | Toda la empresa | Cargar ventas, metas, calendario, concursos, equipo y usuarios, publicaciones, auditoría |
| **Jefe comercial** | Toda la empresa, supervisores y vendedores | Metas, calendario y concursos (equipo en solo lectura) |
| **Supervisor** | **Solo sus vendedores** | Ver equipo, detalle de cada vendedor suyo y concursos de su equipo |
| **Vendedor** | **Solo su información**: venta, meta, avance, proyección, cuánto falta y cuánto debe vender por día, clientes, concursos | Ver y cambiar su clave |

Los permisos se aplican **en el servidor** (`src/worker.js`): un vendedor que intente pedir datos de otro recibe solo los suyos, aunque manipule la URL.

## Instalación con GitHub + Cloudflare (una sola vez)

1. **Base de datos:** en Cloudflare → *Almacenamiento y bases de datos* → **D1** → *Crear base de datos* con el nombre `panel_ventas`. Copia su **ID** (Database ID).
2. **Pega el ID** en `wrangler.jsonc` (en GitHub: abre el archivo → lápiz ✏️ → reemplaza `PEGA-AQUI-EL-ID-DE-D1` → *Commit changes*).
3. Verifica que `"name"` en `wrangler.jsonc` sea **idéntico** al nombre del Worker en Cloudflare (ahora: `panelcosamsur`). Si no coincide, la compilación falla.
4. Cloudflare recompila solo al guardar el commit. Las **tablas se crean solas** la primera vez que se abre la plataforma; no hay que ejecutar SQL.
5. En el Worker → *Configuración* → *Variables y secretos* → **Agregar** → tipo **Secreto**, nombre `SETUP_KEY`, valor una clave larga que inventes (sirve solo para crear el primer usuario) → *Implementar*.
6. Abre la URL `https://panelcosamsur.<tu-subdominio>.workers.dev`: aparece **Primera instalación**. Ingresa la `SETUP_KEY`, tu nombre, usuario y clave: se crea el usuario **desarrollador**. Después, la instalación queda bloqueada.

> Si la compilación falla, abre *Despliegues → ver compilación* y revisa el último mensaje de error: casi siempre es el nombre del Worker (paso 3) o el ID de D1 (paso 2).

## Novedades: historial, equipos, oportunidades y datos de la empresa

- **Cargar historial**: en *Cargar ventas* puedes subir varios Excel a la vez (uno por mes, de 1 a 3 por vez). Se publican en orden de fecha y los meses antiguos no mueven el "cierre" del mes en curso. Recargar un mes lo reemplaza.
- **Archivos TXT/CSV**: además de Excel se pueden subir `.txt`, `.csv`, `.tsv` o `.dat` con la primera línea de nombres de columna. Se leen por partes (archivos grandes sin problema) y detectan solos el separador (tabulación, `;`, `|` o `,`), la codificación y los decimales.
- **Venta diaria** (*Gestión → Venta diaria*): se sube cada día (Excel o TXT). Los días se guardan y suman al mes; subir un día otra vez lo reemplaza. El calendario del mes marca días cargados y pendientes. Al empezar otro mes, el anterior pasa solo al Historial. Para meses pasados usa *Cargar historial*.
- **TXT histórico del ERP**: si el archivo no trae `VALORNETO`, se usa `VANELI` (neto de la línea), las notas de crédito (NCV) se restan, y se reconocen `NOFMPR`, `NOMRPR`, `NORUEN` y `NOKOZO` como familia, marca, rubro y ruta.
- **Historial** (todos los roles; el vendedor ve *Mi historia*): venta mensual, mejor mes, promedio, cumplimiento de meta (carga las metas de meses pasados en *Metas*) y variación contra el mes anterior. El Resumen compara contra el mes anterior a igual fecha.
- **Oportunidades**: clientes que compraban en los últimos 3 meses y aún no compran este mes (con filtro por ruta de hoy/mañana), clientes que compran menos de lo habitual y familias donde el vendedor pesa menos que la empresa. Necesita al menos un mes anterior cargado.
- **Datos de la empresa** (*Gestión → Datos de la empresa*, solo desarrollador y administrativo): nombre, RUT, dirección y título del panel. Se ven en el menú y en el ingreso; «Plataforma creada por CRMC» queda fijo y discreto.
- **Supervisores**: *Equipo comercial → Supervisores y equipos*. Cada supervisor ve solo los vendedores que le asignes.

## Puesta en marcha (orden recomendado)

1. **Cargar ventas** → sube `venta_diaria_diciembre.xlsx`. El Excel se lee en el navegador (≈10 s para 56.000 líneas) y solo se envían totales; se muestra una vista previa con alertas antes de **Publicar**.
2. **Equipo comercial** → asigna un supervisor a cada vendedor (el Excel no trae esa información) y crea los usuarios supervisores desde *+ Nuevo usuario*.
3. **Equipo comercial → Crear accesos para todos**: genera usuario (`v001`, `v002`…) y clave aleatoria para cada vendedor. Las claves se muestran **una sola vez**; cópialas y entrégalas. Cada persona puede cambiarla en *Mi cuenta*.
4. **Metas** → ingresa la meta mensual por vendedor (pega desde Excel o sugiere «mes anterior + X %»).
5. **Calendario** → revisa los días hábiles del mes (lun–sáb hábiles, domingo no, 8 y 25 de diciembre feriados). Cambia un día tocándolo.
6. **Concursos** → crea los incentivos (venta neta, % de meta, clientes con compra, venta de una familia o marca).

Desde ahí, cada día: **Cargar ventas** con el Excel actualizado. Puedes subir el mismo día varias veces: los días del archivo **reemplazan** a los ya cargados, nunca se duplican.

## Cómo se calcula

- **Venta** = `VALORNETO` (neta, sin IVA) de todas las líneas; las notas de crédito (`NCV`) ya vienen negativas y se descuentan. El vendedor es el de la línea (`KOFULIDO` / `NOKOFU`), no quien emitió el documento. Con tu archivo, el total de 1–14 dic es **$434.388.113**, igual al cálculo independiente en pandas.
- **Vendedor vs Canal**: los códigos de 3 dígitos (001–022) son vendedores de terreno. `WEB` (chat ecommerce), `OFI`, `A02`, etc. son *canales*: suman al total de la empresa, pero no entran a rankings ni concursos. Se puede cambiar en *Equipo comercial*.
- **Proyección de cierre** = venta de los días **cerrados** ÷ días hábiles transcurridos × días hábiles del mes. El día en curso (parcial) se muestra en la venta acumulada pero no distorsiona el ritmo: se detecta solo cuando tiene muy pocas líneas, y se puede marcar manualmente al publicar.
- **Necesita por día** = (meta − venta) ÷ días hábiles que quedan.
- **Concursos**: el vendedor ve su posición, su resultado, el avance contra la meta del concurso y cuánto le falta para subir un puesto, **sin ver a los demás**, salvo que actives «los vendedores pueden ver el ranking de los 10 primeros» en ese concurso.

## Seguridad

- Claves con PBKDF2-SHA256 + sal; sesión en cookie `HttpOnly` + `SameSite=Strict`; bloqueo de 10 min tras 5 intentos fallidos; auditoría de ingresos, cargas, cambios de metas y usuarios.
- Plan *Free* de Workers (10 ms de CPU por solicitud): si al iniciar sesión aparece el error 1102, agrega la variable `PBKDF2_ITER` = `10000` en *Settings → Variables* (el valor por defecto es 25000).

## Desarrollo y pruebas locales

```bash
cp .dev.vars.example .dev.vars
npx wrangler dev --port 8799
node scripts/test-e2e.mjs ruta/al/venta_diaria.xlsx   # más de 30 verificaciones de cálculo, permisos y cargas
```

## Estructura

```
src/worker.js        API, login y permisos por rol
src/schema.js        tablas (generado desde schema.sql con scripts/gen-schema.mjs)
schema.sql           tablas D1
public/              interfaz (index.html, style.css, core.js, views-*.js, app.js)
public/aggregate.js  agrega las 72 columnas del ERP a totales por día · vendedor · cliente
scripts/             prueba de extremo a extremo
```
