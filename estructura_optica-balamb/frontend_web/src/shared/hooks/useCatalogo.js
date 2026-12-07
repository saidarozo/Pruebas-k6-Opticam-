// src/shared/hooks/useCatalogo.js
import { useEffect, useMemo, useRef, useState } from 'react';
import { ProductController } from '../../core/controllers/ProductController';

const ordenar = (lista, orden) => {
  const copy = [...lista];
  switch (orden) {
    case 'Nuevo': return copy.sort((a, b) => b.id_producto - a.id_producto);
    case 'Precio: menor a mayor': return copy.sort((a, b) => Number(a.precio) - Number(b.precio));
    case 'Precio: mayor a menor': return copy.sort((a, b) => Number(b.precio) - Number(a.precio));
    case 'Nombre A-Z': return copy.sort((a, b) => a.nombre.localeCompare(b.nombre));
    default: return copy;
  }
};

export const useCatalogo = () => {
  const productController = useMemo(() => new ProductController(), []);

  const [productos, setProductos] = useState([]);
  const [resultadosBusqueda, setResultadosBusqueda] = useState(null);
  const [busqueda, setBusqueda] = useState('');
  const [loading, setLoading] = useState(true);
  const [buscando, setBuscando] = useState(false);

  const [mostrarFiltros, setMostrarFiltros] = useState(false);
  const [mostrarCategorias, setMostrarCategorias] = useState(false);
  const [mostrarMarcas, setMostrarMarcas] = useState(false);
  const [mostrarOrden, setMostrarOrden] = useState(false);

  const [categorias, setCategorias] = useState([]);
  const [categoriaSeleccionada, setCategoriaSeleccionada] = useState('Todos');
  const [marcas, setMarcas] = useState([]);
  const [marcaSeleccionada, setMarcaSeleccionada] = useState('Todas');
  const [ordenSeleccionado, setOrdenSeleccionado] = useState('Nuevo');
  const [precioMin, setPrecioMin] = useState('');
  const [precioMax, setPrecioMax] = useState('');
  const [paginaActual, setPaginaActual] = useState(1);
  const productosPorPagina = 9;
  const gridRef = useRef(null);

  const cargarProductos = async () => {
    try {
      setLoading(true);
      const data = await productController.getProductos();
      setProductos(data);
    } catch (error) {
      console.error('Error cargando productos:', error);
    } finally {
      setLoading(false);
    }
  };

  const cargarCategorias = async () => {
    try { setCategorias(await productController.getCategorias()); }
    catch (error) { console.error(error); }
  };

  const cargarMarcas = async () => {
    try { setMarcas(await productController.getMarcas()); }
    catch (error) { console.error(error); }
  };

  useEffect(() => {
    void cargarProductos();
    void cargarCategorias();
    void cargarMarcas();
  }, []);

  useEffect(() => {
    const texto = busqueda.trim();

    if (texto === '') {
      setResultadosBusqueda(null);
      setBuscando(false);
      return;
    }

    let cancelado = false;
    const timeout = setTimeout(async () => {
      try {
        setBuscando(true);
        const resultados = await productController.buscarProductos(texto);
        if (!cancelado) setResultadosBusqueda(resultados);
      } catch (error) {
        console.error('Error buscando:', error);
        if (!cancelado) setResultadosBusqueda([]);
      } finally {
        if (!cancelado) setBuscando(false);
      }
    }, 400);

    return () => {
      cancelado = true;
      clearTimeout(timeout);
    };
  }, [busqueda]);

  const productosFiltrados = useMemo(() => {
    const base = resultadosBusqueda ?? productos;

    const minNum = precioMin === '' ? Number.NaN : Number(precioMin);
    const maxNum = precioMax === '' ? Number.NaN : Number(precioMax);
    const min = Number.isNaN(minNum) ? 0 : minNum;
    const max = Number.isNaN(maxNum) ? Infinity : maxNum;

    const filtrados = base.filter((p) => {
      const precio = Number(p.precio);
      if (categoriaSeleccionada !== 'Todos' && p.tipo_categoria !== categoriaSeleccionada) return false;
      if (marcaSeleccionada !== 'Todas' && p.marca !== marcaSeleccionada) return false;
      if (precio < min || precio > max) return false;
      return true;
    });

    return ordenar(filtrados, ordenSeleccionado);
  }, [
    productos,
    resultadosBusqueda,
    categoriaSeleccionada,
    marcaSeleccionada,
    precioMin,
    precioMax,
    ordenSeleccionado,
  ]);

  useEffect(() => {
    setPaginaActual(1);
  }, [busqueda, categoriaSeleccionada, marcaSeleccionada, ordenSeleccionado, precioMin, precioMax]);

  useEffect(() => {
    if (paginaActual === 1) return;
    if (gridRef.current) {
      const y = gridRef.current.getBoundingClientRect().top + window.scrollY - 90;
      window.scrollTo({ top: y, behavior: 'smooth' });
    }
  }, [paginaActual]);

  const filtrarPorCategoria = (categoria) => {
    setCategoriaSeleccionada(categoria);
    setMostrarCategorias(false);
  };

  const filtrarPorMarca = (marca) => {
    setMarcaSeleccionada(marca);
    setMostrarMarcas(false);
  };

  const ordenarProductos = (tipo) => {
    setOrdenSeleccionado(tipo);
    setMostrarOrden(false);
  };

  const aplicarFiltrosAvanzados = () => {
    setMostrarFiltros(false);
  };

  const limpiarFiltros = () => {
    setPrecioMin('');
    setPrecioMax('');
    setMostrarFiltros(false);
  };

  const totalPaginas = Math.ceil(productosFiltrados.length / productosPorPagina);
  const indiceUltimo = paginaActual * productosPorPagina;
  const indicePrimero = indiceUltimo - productosPorPagina;
  const productosPaginados = productosFiltrados.slice(indicePrimero, indiceUltimo);

  const generarPaginas = () => {
    const paginas = [];
    const delta = 1;
    if (totalPaginas <= 7) {
      for (let i = 1; i <= totalPaginas; i++) paginas.push(i);
      return paginas;
    }
    paginas.push(1);
    if (paginaActual > delta + 2) paginas.push('...');
    const inicio = Math.max(2, paginaActual - delta);
    const fin = Math.min(totalPaginas - 1, paginaActual + delta);
    for (let i = inicio; i <= fin; i++) paginas.push(i);
    if (paginaActual < totalPaginas - delta - 1) paginas.push('...');
    paginas.push(totalPaginas);
    return paginas;
  };

  return {
    productos, productosFiltrados, busqueda, setBusqueda, loading, buscando,
    mostrarFiltros, setMostrarFiltros, mostrarCategorias, setMostrarCategorias,
    mostrarMarcas, setMostrarMarcas, mostrarOrden, setMostrarOrden,
    categorias, categoriaSeleccionada, marcas, marcaSeleccionada,
    ordenSeleccionado, precioMin, setPrecioMin, precioMax, setPrecioMax,
    paginaActual, setPaginaActual, totalPaginas, productosPaginados,
    gridRef, filtrarPorCategoria, filtrarPorMarca, ordenarProductos,
    aplicarFiltrosAvanzados, limpiarFiltros, generarPaginas,
    cargarProductos,
  };
};
