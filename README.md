<div align="center">

<img src="docs/logo.svg" width="88" alt="Sheets Tab Folders logo">

# Google Sheets Tab Folders

**Menos pestañas. Más organización.**

Una extensión de navegador que añade carpetas desplegables a Google Sheets para organizar, encontrar y navegar entre hojas de cálculo sin modificar sus datos.

![Versión](https://img.shields.io/badge/versión-1.4.0-1a73e8)
![Manifest](https://img.shields.io/badge/Manifest-V3-34a853)
![Chrome](https://img.shields.io/badge/Chrome-Extensión-4285f4)
![JavaScript](https://img.shields.io/badge/JavaScript-ES6%2B-f7df1e)

[Descargar extensión (ZIP)](https://github.com/GiovannyCOL1/sheets-tab-folders/archive/refs/heads/main.zip) · [Instalación](#instalación) · [Reportar un problema](https://github.com/GiovannyCOL1/sheets-tab-folders/issues/new)

</div>

---

## ¿Qué problema resuelve?

Cuando un documento de Google Sheets contiene decenas de pestañas —por ejemplo, registros diarios, reportes, facturas o turnos— encontrar una hoja concreta puede resultar incómodo. Sheets Tab Folders añade una barra de navegación inferior con carpetas automáticas y personalizadas, manteniendo la barra nativa disponible.

La agrupación es visual: no crea nuevas hojas, no cambia sus nombres ni mueve sus datos. Puedes conservar la estructura original del documento y organizar tu propia vista de trabajo.

## Funcionalidades

| Función | Qué permite hacer |
| --- | --- |
| 📅 Carpetas por mes y año | Agrupa automáticamente las pestañas cuyos nombres tienen formato de fecha. |
| 📁 Carpetas personalizadas | Crea grupos con un nombre, un color y las pestañas que selecciones. |
| 🎨 Personalización | Cambia el nombre y color de las carpetas automáticas o personalizadas mediante una paleta de ocho colores. |
| 🧭 Navegación rápida | Abre una carpeta y selecciona una pestaña para activar la hoja original en Google Sheets. |
| 📌 Pestañas sin agrupar | Muestra las hojas no agrupadas como accesos directos en la nueva barra. |
| 🖱️ Menú contextual | Integra la opción **Agregar a carpeta** en el menú de pestañas reconocido de Google Sheets. |
| 👁️ Visibilidad | Permite ocultar visualmente las pestañas nativas agrupadas e inactivas para reducir el desorden. |
| ↔️ Barra plegable | Contrae la barra de carpetas y vuelve a expandirla cuando la necesites. |
| 💾 Preferencias locales | Conserva los grupos personalizados, colores, nombres y preferencias de visualización por documento. |
| 🔄 Actualización automática | Detecta cambios en las pestañas visibles y en la hoja activa para actualizar la interfaz. |
| ↔️ Orden manual | Arrastra las carpetas a los bordes de otras para cambiar su posición. |
| 🗂️ Subcarpetas | Anida carpetas automáticas o personalizadas en otras carpetas, con varios niveles de jerarquía. |
| 🔒 Bloqueo de organización | Impide arrastrar, crear, editar, eliminar o reasignar carpetas mientras está activado. |

## Cómo funciona

### 1. Agrupación automática

Las pestañas que tienen un nombre con formato de fecha se agrupan por mes y año. Se admiten separadores `/`, `-` y `.`, con día y mes de uno o dos dígitos y año de cuatro dígitos (1900–2100).

Ejemplo de organización:

```text
Google Sheets
├── RESUMEN                 (acceso directo)
├── CLIENTES                (acceso directo)
├── 📁 NOVIEMBRE 2026
│   ├── 01/11/2026
│   ├── 15-11-2026
│   └── 30.11.2026
└── 📁 DICIEMBRE 2026
    ├── 01/12/2026
    └── 17/12/2026
```

Las carpetas automáticas se ordenan cronológicamente y sus hojas fechadas se ordenan por día. Las pestañas sin fecha permanecen como accesos directos salvo que se asignen a una carpeta.

### 2. Organización personalizada

- Pulsa el botón **+** de la barra inferior.
- Escribe un nombre (por ejemplo, Clientes, Reportes o Pendientes).
- Selecciona un color y marca las pestañas que deseas incluir.
- Pulsa **Crear carpeta**.

Para modificar una carpeta, haz clic derecho sobre ella o usa el icono de edición de su panel desplegable. Las carpetas personalizadas también pueden eliminarse sin borrar las hojas originales.

### 3. Acceso desde Google Sheets

Abre el menú contextual de una pestaña nativa y selecciona **Agregar a carpeta**. Puedes elegir una carpeta existente, crear una nueva o quitar una asignación manual cuando corresponda.

Las asignaciones personalizadas tienen prioridad sobre la agrupación automática. Las pestañas sin fecha también pueden añadirse a una carpeta mensual. Al retirar una asignación manual de una hoja con fecha, esta vuelve a su agrupación automática correspondiente.

### 4. Controles de navegación

- **Carpeta:** abre un panel con las hojas que contiene y un contador de pestañas.
- **Ojo:** alterna la visibilidad de las pestañas nativas agrupadas e inactivas; la hoja activa se mantiene visible.
- **Flecha:** contrae o expande la barra de carpetas.
- **Escape:** cierra los paneles y diálogos de la extensión.

### 5. Orden manual y subcarpetas (v1.4.0)

- **Reordenar:** arrastra una carpeta hacia el borde izquierdo o derecho de otra carpeta en la barra. Una línea azul indica la posición de destino. Dentro del menú, utiliza el borde superior o inferior de una subcarpeta.
- **Anidar:** arrastra una carpeta al centro de otra; el contorno azul discontinuo indica que se convertirá en su subcarpeta. Pulsa la carpeta superior para desplegar sus subcarpetas.
- **Mover sin arrastrar:** abre el editor de una carpeta y utiliza **Ubicación de la carpeta** para elegir su carpeta superior o devolverla a la barra principal.
- **Bloquear:** pulsa el candado situado junto a los controles de la derecha. Con el candado cerrado puedes seguir navegando, pero no modificar la organización de carpetas. Pulsa de nuevo para desbloquear.
- **Eliminar un contenedor:** sus subcarpetas pasan al nivel inmediatamente superior; no se eliminan hojas de Google Sheets.

Ejemplo:

```text
📁 2026
├── 📁 OCTUBRE 2026
│   └── 01/10/2026
├── 📁 NOVIEMBRE 2026
│   └── 03/11/2026
└── 📁 DICIEMBRE 2026
    └── 17/12/2026
```

Crea primero una carpeta personalizada llamada **2026** (puede estar vacía) y arrastra los meses a su centro. Los contadores de una carpeta superior incluyen las hojas de sus subcarpetas, sin duplicar nombres. El orden, la jerarquía y el candado se guardan localmente por documento. La extensión impide crear dependencias circulares entre carpetas.

El candado protege únicamente la organización de la extensión, no los datos ni los permisos de edición de Google Sheets.

## Productividad y automatización (v1.4.0)

| Función | Cómo utilizarla |
| --- | --- |
| Búsqueda global | Pulsa la lupa o `Ctrl/⌘ + Alt + F`. Busca por nombre, fecha o ruta de carpetas; Enter abre el primer resultado. |
| Búsqueda en carpeta | Escribe en el campo que aparece al abrir una carpeta para buscar en sus hojas y subcarpetas. |
| Favoritos | Pulsa la estrella junto a una hoja en los resultados; consulta tus favoritos desde la estrella de la barra. |
| Recientes | El icono de historial muestra hasta 40 hojas visitadas, ordenadas por uso reciente. |
| Carpetas anuales | Activa la opción en Configuración para crear carpetas por año y agrupar meses no organizados manualmente. Se conservan las decisiones manuales previas. |
| Selección múltiple | Abre Organizar, marca carpetas u hojas y elige su destino. Puedes devolverlas a la barra principal. |
| Deshacer y rehacer | En Organizar, recupera hasta 20 cambios de organización guardados localmente. No deshace cambios en las celdas. |
| Reglas | En Configuración, crea reglas por texto contenido, prefijo, sufijo o coincidencia exacta y elige una carpeta personalizada. Se aplican antes de la agrupación por fecha, después de las asignaciones manuales. |
| Copias JSON | Exporta e importa tu organización, favoritos, apariencia e idioma. Confirma antes de reemplazar la organización. |
| Chrome Sync | Guarda o restaura voluntariamente una copia de preferencias del documento mediante la cuenta del navegador. No hay sincronización continua; si la copia supera el límite de almacenamiento, utiliza JSON. |
| Apariencia e idioma | Selecciona modo claro, oscuro o sistema, y español, inglés o portugués. Los nombres de las hojas y carpetas personalizadas no se traducen. |

Los controles se mantienen en la barra inferior y el menú de cada carpeta continúa abriéndose sobre su botón. El candado protege la organización, incluidos los cambios por lotes, las reglas, la restauración y la edición de favoritos; sigue siendo posible navegar, buscar y exportar una copia.

### Identidad de las hojas y privacidad

Cuando Google Sheets expone un identificador inequívoco de hoja en su interfaz, la extensión intenta conservar las referencias de organización y favoritos al renombrarla. Si no existe ese identificador accesible, se conserva el mecanismo basado en nombres. No se solicita acceso adicional a APIs de Google.

El almacenamiento local es el comportamiento predeterminado. La copia opcional de Chrome Sync incluye nombres de hojas y carpetas y preferencias de organización, pero no valores de celdas. Exportar un JSON también puede revelar esos nombres; mantenlo privado si son sensibles. No se añaden permisos de navegador.

### Pruebas y preparación para distribución

- Ejecuta `node --test tests/model.test.cjs` con Node.js 18+ para probar la lógica de agrupación, orden, anidamiento, reglas, búsqueda, historial, importación y bloqueo.
- El repositorio incluye una [página de presentación](docs/index.html) y un logotipo vectorial original.
- Consulta [la lista de comprobación](docs/RELEASE.md) antes de distribuir la extensión. La revisión manual en Google Sheets y la publicación en Chrome Web Store todavía están pendientes.

## Instalación

La versión actual se distribuye como código fuente para instalarla en modo desarrollador. No es necesario compilar el proyecto ni instalar dependencias.

### Google Chrome

1. [Descarga el archivo ZIP](https://github.com/GiovannyCOL1/sheets-tab-folders/archive/refs/heads/main.zip) y descomprímelo.
2. Abre `chrome://extensions` en Chrome.
3. Activa **Modo de desarrollador**.
4. Pulsa **Cargar descomprimida**.
5. Selecciona la carpeta que contiene directamente `manifest.json`, `content.js` y `content.css`.
6. Abre o recarga un documento de [Google Sheets](https://docs.google.com/spreadsheets/).

La nueva barra aparece en la parte inferior cuando se detectan las pestañas del documento.

También puedes obtener el código con Git:

```bash
git clone https://github.com/GiovannyCOL1/sheets-tab-folders.git
```

Después, carga la carpeta clonada siguiendo los mismos pasos. La instalación se realiza manualmente; esta documentación no presupone que exista una publicación en Chrome Web Store.

## Privacidad y permisos

La extensión está diseñada para funcionar localmente en el navegador.

| Permiso | Finalidad |
| --- | --- |
| `storage` | Guardar las preferencias de organización mediante `chrome.storage.local`. |
| `https://docs.google.com/spreadsheets/*` | Ejecutar el código y aplicar los estilos exclusivamente en las páginas de Google Sheets que coinciden con este patrón. |

El código de la versión 1.4.0 inspecciona los nombres de las pestañas, el identificador del documento y su estado de selección. No lee los valores de las celdas para realizar la agrupación ni incluye llamadas de red propias. Las preferencias se guardan localmente salvo que el usuario solicite una copia en Chrome Sync. No requiere una cuenta adicional ni credenciales de la API de Google.

El orden manual, las relaciones entre carpetas y el bloqueo se almacenan junto con las demás preferencias. La configuración queda en el perfil local del navegador, separada por identificador de documento. No se sincroniza automáticamente con colaboradores. Puedes exportar JSON o guardar y restaurar manualmente una copia mediante Chrome Sync.

## Arquitectura técnica

```text
sheets-tab-folders/
├── manifest.json    # Configuración Manifest V3, permisos y scripts
├── content.js       # Agrupación, interfaz, eventos y almacenamiento
├── content.css      # Estilos de la barra, carpetas, menús y diálogos
└── README.md        # Documentación del proyecto
```

- **JavaScript nativo:** inspecciona el DOM de Google Sheets, construye los grupos y conecta los controles de la interfaz con las pestañas originales.
- **MutationObserver:** observa cambios en la zona de pestañas y aplica un debounce de 180 ms; también se escuchan eventos de navegación y selección.
- **Chrome Storage API:** utiliza una clave local por documento (`gsf_state_<spreadsheetId>`) para persistir preferencias.
- **CSS e iconos SVG:** interfaz inspirada en Material Design y Google Workspace, sin dependencias de paquetes externos.

## Compatibilidad y limitaciones

- Diseñada para Google Sheets en navegador de escritorio con soporte de extensiones Manifest V3. No se ha documentado una prueba de compatibilidad con Firefox, Safari ni la aplicación móvil; tampoco se ha completado todavía la prueba visual de v1.4.0.
- Depende de las clases y estructura interna de la interfaz de Google Sheets. Un cambio de Google puede requerir actualizar la extensión.
- El menú contextual reconoce opciones nativas en español e inglés.
- Las fechas se reconocen por el nombre de la hoja, no por su contenido. La validación comprueba rangos básicos, pero no verifica todos los días válidos de cada mes.
- Las asignaciones manuales utilizan nombres con migración cuando se detecta un identificador estable de la hoja; renombrar una hoja sin ese identificador puede requerir reasignarla. Las asignaciones manuales y reglas tienen prioridad sobre la agrupación mensual.
- La agrupación y ocultación son locales y visuales; no equivalen a cambiar permisos ni a ocultar una hoja para otros colaboradores.

## Soporte y contribuciones

Si encuentras un error o quieres sugerir una mejora, puedes abrir un [issue en GitHub](https://github.com/GiovannyCOL1/sheets-tab-folders/issues). Incluye, si es posible, el navegador, la versión de la extensión, los pasos para reproducir el problema y una captura sin datos privados.

## Autor y licencia

Desarrollado por [GiovannyCOL1](https://github.com/GiovannyCOL1).

Este es un proyecto independiente, no oficial ni afiliado a Google. Google Sheets es un producto de Google.

El repositorio es público. Actualmente no incluye una licencia explícita; la disponibilidad pública del código no concede por sí sola una licencia de uso, modificación o redistribución.

---

<div align="center">

**Organiza tus hojas. Recupera tu espacio de trabajo.**

Si el proyecto te resulta útil, puedes apoyarlo con una ⭐ en GitHub.

</div>
