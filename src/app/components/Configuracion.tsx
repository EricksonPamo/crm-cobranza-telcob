import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Tareas } from './tareas/Tareas';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs';
import { Empresa } from './configuracion/Empresa';
import { Producto } from './configuracion/Producto';
import { Base } from './configuracion/Base';
import { CargueModule } from './configuracion/Cargue';
import { Plantilla } from './configuracion/Plantilla';
import { Tipificacion } from './configuracion/Tipificacion';
import { SegmentacionCartera } from './configuracion/SegmentacionCartera';
import { SegmentoUsuario } from './configuracion/SegmentoUsuario';
import { Building2, Package, Database, Upload, FileText, Tags, Layers, UsersRound, ListTodo } from 'lucide-react';

export function Configuracion() {
  const { currentUser } = useAuth();
  // El Supervisor entra a Configuracion solo para crear y administrar tareas.
  const soloTareas = currentUser?.rol === 'supervisor';
  const [pestana, setActiveTab] = useState('empresa');
  // El usuario se carga despues del primer render: la pestana se decide en cada render.
  const activeTab = soloTareas ? 'tareas' : pestana;

  const renderContent = () => {
    switch (activeTab) {
      case 'empresa': return <Empresa />;
      case 'producto': return <Producto />;
      case 'base': return <Base />;
      case 'cargue': return <CargueModule />;
      case 'plantilla': return <Plantilla />;
      case 'tipificacion': return <Tipificacion />;
      case 'segmentacion': return <SegmentacionCartera />;
      case 'segmento-usuario': return <SegmentoUsuario />;
      case 'tareas': return <Tareas />;
      default: return <Empresa />;
    }
  };

  return (
    <div className="p-8">
      <div className="mb-8">
        <h1 className="text-3xl font-semibold text-gray-900 mb-2">
          Configuración del Sistema
        </h1>
        <p className="text-gray-600">
          Configure los parámetros generales del CRM de cobranza
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className={`grid w-full ${soloTareas ? 'grid-cols-1' : 'grid-cols-9'} lg:w-auto bg-gray-300 p-1`}>
          {!soloTareas && (<>
          <TabsTrigger value="empresa" className="gap-1.5 data-[state=active]:bg-white"><Building2 className="w-4 h-4" />Empresa</TabsTrigger>
          <TabsTrigger value="producto" className="gap-1.5 data-[state=active]:bg-white"><Package className="w-4 h-4" />Producto</TabsTrigger>
          <TabsTrigger value="base" className="gap-1.5 data-[state=active]:bg-white"><Database className="w-4 h-4" />Base</TabsTrigger>
          <TabsTrigger value="cargue" className="gap-1.5 data-[state=active]:bg-white"><Upload className="w-4 h-4" />Cargue</TabsTrigger>
          <TabsTrigger value="plantilla" className="gap-1.5 data-[state=active]:bg-white"><FileText className="w-4 h-4" />Plantilla</TabsTrigger>
          <TabsTrigger value="tipificacion" className="gap-1.5 data-[state=active]:bg-white"><Tags className="w-4 h-4" />Tipificación</TabsTrigger>
          <TabsTrigger value="segmentacion" className="gap-1.5 data-[state=active]:bg-white"><Layers className="w-4 h-4" />Segmentación</TabsTrigger>
          <TabsTrigger value="segmento-usuario" className="gap-1.5 data-[state=active]:bg-white"><UsersRound className="w-4 h-4" />Segmento Usuario</TabsTrigger>
          </>)}
          <TabsTrigger value="tareas" className="gap-1.5 data-[state=active]:bg-white"><ListTodo className="w-4 h-4" />Tareas</TabsTrigger>
        </TabsList>

        <div className="space-y-6">
          {renderContent()}
        </div>
      </Tabs>
    </div>
  );
}