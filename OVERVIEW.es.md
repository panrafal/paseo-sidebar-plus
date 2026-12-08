Sidebar+ es una vista de barra lateral en la que creas grupos para tus proyectos o agrupas los espacios de trabajo por estado o etiqueta. Las filas de los espacios de trabajo muestran el estado del agente y pueden incluir la rama, el pull request, las comprobaciones y los servicios.

## Configuración

- Requiere Paseo 0.16.0 o posterior en el daemon y en la app.
- Después de instalarlo, elige **Sidebar+** en **Ajustes > Barra lateral**. Elige ahí la barra lateral predeterminada para volver.
- Selecciona el botón de controles deslizantes en la parte superior de la vista para abrir **Preferencias de vista**. Ahí puedes cambiar los campos de las filas, el tamaño de texto, el alto de fila o la sangría.
- Disponible en inglés, chino (simplificado), japonés, coreano, español, francés, portugués (Brasil), ruso y árabe.

## Organizar

- **Grupos y subgrupos:** pon los proyectos en grupos, con un nivel de subgrupos, cada uno con un color y un icono o emoji.
- **Arrastrar para ordenar:** reordena grupos, subgrupos, proyectos y espacios de trabajo fijados, o arrastra un proyecto a otro grupo. En pantallas táctiles, mantén pulsado primero.
- **Contraer:** los grupos y proyectos contraídos muestran un recuento, coloreado según el estado cuando algo requiere atención o está en curso. Con Contar espacios por estado, muestran un recuento de color por estado. El botón Contraer todo del encabezado contrae o expande todas las secciones a la vez.
- **Abrir el primer espacio:** opcional. Un clic en el nombre de un proyecto abre su primer espacio de trabajo, y la flecha contrae el proyecto.
- **Agrupar por:** proyecto, estado o etiqueta.
- **Orden:** por nombre, última actividad o fecha de creación, o Manual para arrastrar los espacios de trabajo a un orden guardado. En Manual, Espacios nuevos elige dónde quedan los que no se han arrastrado.
- **Límites:** muestra los pocos espacios de trabajo más recientes de cada sección de proyecto o etiqueta, y oculta los que llevan sin tocarse un número de días fijado. El resto queda tras una fila Mostrar más, el recuento del encabezado sigue siendo el total, el espacio de trabajo abierto siempre se muestra, y la búsqueda o los filtros ignoran los límites.

## Filas de espacios de trabajo

- **Estado:** en curso, requiere entrada, atención, listo o fallido.
- **Línea 1:** el título, cuántos agentes están en ejecución (subagentes incluidos) y la última actividad, cada uno cuando su opción está activada.
- **Campos:** rama, proyecto, pull request, comprobaciones, cambios, servicios en ejecución y etiquetas. Pon cada uno en la línea 2 o en la línea 3, u ocúltalo. Las filas fijadas siempre muestran su proyecto.
- **Pull requests:** número y estado, cuando el host los tiene. Pulsa un pull request con enlace para abrirlo en el navegador.
- **Servicios:** servicios en ejecución, con puertos cuando estén disponibles.
- **Filas cortas:** las líneas vacías se ocultan, así que los espacios de trabajo sencillos ocupan una sola línea.

## Buscar

- **Búsqueda:** coincide con título, rama, proyecto, etiqueta y host.
- **Filtros:** por host, proyecto o etiqueta.
- **Ir al actual:** vuelve a mostrar el espacio de trabajo abierto y expande su grupo si hace falta.
- **Encabezados fijos:** mantienen a la vista el grupo y el proyecto actuales en la web y en el escritorio.

## Acciones

- **Menú del espacio de trabajo:** copiar ruta o rama, renombrar, fijar, etiquetas y archivar con un paso de confirmación, o al instante con una barra para deshacer durante unos segundos.
- **Menú del proyecto:** nuevo espacio de trabajo, copiar ruta, color e icono, mover a un grupo y archivar espacios de trabajo.
- **Archivado en bloque:** archiva a la vez muchos espacios de trabajo de un proyecto, con selecciones rápidas para los listos, fusionados e inactivos. Los espacios de trabajo en curso, que requieren entrada, fijados o abiertos en ese momento, y los que tienen un pull request abierto o en borrador, no se seleccionan por defecto.
- **Seleccionar varios:** Seleccionar en el menú de un espacio de trabajo, grupo o proyecto convierte la lista en casillas, con los espacios de trabajo del grupo ya seleccionados. Un panel abajo archiva, añade o quita etiquetas, mueve a un grupo, oculta, marca como leído o no leído, o copia los detalles de cada espacio de trabajo seleccionado.

## Acceso a datos

- Lee espacios de trabajo, proyectos y hosts de tus hosts de Paseo conectados, incluidos los detalles de pull requests, comprobaciones y servicios.
- Solo cambia un espacio de trabajo (renombrar, fijar, etiquetas, archivar) cuando eliges esa acción.
- Los grupos, el orden de los proyectos, los colores e iconos de los encabezados, las preferencias de vista y el orden manual de los espacios de trabajo y de los fijados se guardan en los ajustes del plugin en el host de Paseo y los comparten sus dispositivos.
- Los filtros y el estado contraído se guardan en cada dispositivo.
- No contacta con ningún servicio fuera de Paseo. Los enlaces de pull requests se abren en tu navegador.
