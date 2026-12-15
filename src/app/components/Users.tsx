import { useState, useEffect, useMemo } from 'react';
import { User, UserRole, roleMapAppToBD, roleMapBDtoApp } from '../types/user';
import { cambiarPasswordUsuario, createUsuario, deleteUsuario, getUsuarios, updateUsuario, type PerfilUsuario } from '../lib/db';
import { mensajeError } from '../lib/formato';
import { useAuth } from '../contexts/AuthContext';
import { roleLabels, roleColors } from '../data/modules';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import { Badge } from './ui/badge';
import { IconoTipoUsuario } from './ui/IconoTipoUsuario';
import { Plus, Pencil, Trash2, Search } from 'lucide-react';
import { toast, confirmar } from '@/app/lib/mensajes';

/** Usuario de la pantalla: el del app mas el nombre de acceso. */
type UsuarioFila = User & { username: string };

function aUsuario(u: PerfilUsuario): UsuarioFila {
  return {
    id: u.id,
    username: u.username,
    nombre: u.nombre_completo,
    email: u.email,
    telefono: u.telefono ?? '',
    rol: roleMapBDtoApp[u.tipo_usuario] || 'asesor',
    estado: u.estado === 'activo' ? 'activo' : 'inactivo',
    fechaCreacion: u.fecha_creacion,
  };
}

export function Users() {
  const { currentUser } = useAuth();
  const [users, setUsers] = useState<UsuarioFila[]>([]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UsuarioFila | null>(null);
  const [formData, setFormData] = useState<Partial<User>>({
    nombre: '',
    email: '',
    telefono: '',
    rol: 'asesor',
    estado: 'activo',
  });

  useEffect(() => {
    loadUsers();
  }, []);

  const loadUsers = async () => {
    try {
      setUsers((await getUsuarios()).map(aUsuario));
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudieron cargar los usuarios'));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const telefono = (formData.telefono ?? '').trim();
    if (telefono && !/^\d{9}$/.test(telefono)) {
      toast.error('El teléfono debe tener 9 dígitos');
      return;
    }
    if (!editingUser && password.length < 8) {
      toast.error('La contraseña debe tener al menos 8 caracteres');
      return;
    }
    if (editingUser && password && password.length < 8) {
      toast.error('La nueva contraseña debe tener al menos 8 caracteres');
      return;
    }

    setGuardando(true);
    try {
      const datos = {
        nombre_completo: formData.nombre!.trim(),
        email: formData.email!.trim(),
        telefono,
        tipo_usuario: roleMapAppToBD[formData.rol as UserRole],
        estado: formData.estado as string,
      };
      if (editingUser) {
        await updateUsuario(editingUser.id, datos);
        if (password) await cambiarPasswordUsuario(editingUser.id, password);
        toast.success('Usuario actualizado correctamente');
      } else {
        await createUsuario({ ...datos, username: username.trim(), password });
        toast.success('Usuario creado correctamente');
      }
      resetForm();
      await loadUsers();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo guardar el usuario'));
    } finally {
      setGuardando(false);
    }
  };

  const handleEdit = (user: UsuarioFila) => {
    setEditingUser(user);
    setUsername(user.username);
    setPassword('');
    setFormData({
      nombre: user.nombre,
      email: user.email,
      telefono: user.telefono,
      rol: user.rol,
      estado: user.estado,
    });
    setIsDialogOpen(true);
  };

  // Los usuarios no se borran: se desactivan y conservan su historial de gestiones.
  const handleDelete = async (userId: string) => {
    if (userId === currentUser?.id) {
      toast.error('No puede desactivar su propio usuario');
      return;
    }
    if (!(await confirmar('¿Está seguro de desactivar este usuario? No podrá iniciar sesión.'))) return;
    try {
      await deleteUsuario(userId);
      toast.success('Usuario desactivado correctamente');
      await loadUsers();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo desactivar el usuario'));
    }
  };

  const resetForm = () => {
    setFormData({
      nombre: '',
      email: '',
      telefono: '',
      rol: 'asesor',
      estado: 'activo',
    });
    setUsername('');
    setPassword('');
    setEditingUser(null);
    setIsDialogOpen(false);
  };

  const filteredUsers = useMemo(
    () =>
      users.filter(
        (user) =>
          user.nombre.toLowerCase().includes(searchTerm.toLowerCase()) ||
          user.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
          user.username.toLowerCase().includes(searchTerm.toLowerCase()) ||
          roleLabels[user.rol].toLowerCase().includes(searchTerm.toLowerCase())
      ),
    [users, searchTerm]
  );

  return (
    <div className="p-8">
      <div className="mb-8">
        <h1 className="text-3xl font-semibold text-gray-900 mb-2">
          Gestión de Usuarios
        </h1>
        <p className="text-gray-600">Administra los usuarios del sistema</p>
      </div>

      <div className="bg-white rounded-lg shadow">
        <div className="p-6 border-b border-gray-200">
          <div className="flex flex-col sm:flex-row gap-4 justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
              <Input
                type="text"
                placeholder="Buscar usuarios..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-10"
              />
            </div>

            <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
              <DialogTrigger asChild>
                <Button onClick={() => resetForm()}>
                  <Plus className="w-4 h-4 mr-2" />
                  Nuevo Usuario
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>
                    {editingUser ? 'Editar Usuario' : 'Nuevo Usuario'}
                  </DialogTitle>
                  <DialogDescription>
                    Complete los datos del usuario
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="username">Usuario</Label>
                    <Input
                      id="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value.replace(/\s/g, ''))}
                      disabled={!!editingUser}
                      maxLength={50}
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="password">{editingUser ? 'Nueva Contraseña (opcional)' : 'Contraseña'}</Label>
                    <Input
                      id="password"
                      type="password"
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={editingUser ? 'Dejar en blanco para mantenerla' : 'Mínimo 8 caracteres'}
                      required={!editingUser}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="nombre">Nombre Completo</Label>
                    <Input
                      id="nombre"
                      value={formData.nombre}
                      onChange={(e) =>
                        setFormData({ ...formData, nombre: e.target.value })
                      }
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="email">Email</Label>
                    <Input
                      id="email"
                      type="email"
                      value={formData.email}
                      onChange={(e) =>
                        setFormData({ ...formData, email: e.target.value })
                      }
                      required
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="telefono">Teléfono</Label>
                    <Input
                      id="telefono"
                      value={formData.telefono}
                      inputMode="numeric"
                      maxLength={9}
                      placeholder="9 dígitos"
                      onChange={(e) =>
                        setFormData({ ...formData, telefono: e.target.value.replace(/\D/g, '').slice(0, 9) })
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="rol">Tipo de Usuario</Label>
                    <Select
                      value={formData.rol}
                      onValueChange={(value) =>
                        setFormData({ ...formData, rol: value as UserRole })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="admin">Administrador</SelectItem>
                        <SelectItem value="supervisor">Supervisor</SelectItem>
                        <SelectItem value="asesor">Asesor</SelectItem>
                        <SelectItem value="analista">Analista</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="estado">Estado</Label>
                    <Select
                      value={formData.estado}
                      onValueChange={(value) =>
                        setFormData({
                          ...formData,
                          estado: value as 'activo' | 'inactivo',
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="activo">Activo</SelectItem>
                        <SelectItem value="inactivo">Inactivo</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex gap-3 pt-4">
                    <Button type="submit" className="flex-1" disabled={guardando}>
                      {editingUser ? 'Actualizar' : 'Crear Usuario'}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={resetForm}
                      className="flex-1"
                    >
                      Cancelar
                    </Button>
                  </div>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nombre</TableHead>
                <TableHead>Usuario</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Teléfono</TableHead>
                <TableHead>Tipo de Usuario</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Fecha Creación</TableHead>
                <TableHead className="text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredUsers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-gray-500">
                    No se encontraron usuarios
                  </TableCell>
                </TableRow>
              ) : (
                filteredUsers.map((user) => (
                  <TableRow key={user.id}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <IconoTipoUsuario tipo={user.rol} />
                        <span>{user.nombre}</span>
                      </div>
                    </TableCell>
                    <TableCell>{user.username}</TableCell>
                    <TableCell>{user.email}</TableCell>
                    <TableCell>{user.telefono || '-'}</TableCell>
                    <TableCell>
                      <Badge className={roleColors[user.rol]}>
                        {roleLabels[user.rol]}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={user.estado === 'activo' ? 'default' : 'secondary'}
                      >
                        {user.estado === 'activo' ? 'Activo' : 'Inactivo'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {new Date(user.fechaCreacion).toLocaleDateString()}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleEdit(user)}
                        >
                          <Pencil className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDelete(user.id)}
                          disabled={user.estado === 'inactivo' || user.id === currentUser?.id}
                          title="Desactivar usuario"
                        >
                          <Trash2 className="w-4 h-4 text-red-600" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}