import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { User, roleMapBDtoApp } from '../types/user';
import * as db from '../lib/db';

interface AuthContextType {
  currentUser: User | null;
  login: (username: string, password: string) => Promise<boolean>;
  logout: () => void;
  isAuthenticated: boolean;
  authError: string | null;
  cargando: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function aUsuarioApp(dbUser: db.UsuarioSesion): User {
  return {
    id: dbUser.id,
    nombre: dbUser.nombre_completo,
    email: dbUser.email,
    telefono: dbUser.telefono ?? '',
    rol: roleMapBDtoApp[dbUser.tipo_usuario] || 'cobrador',
    estado: dbUser.estado === 'activo' ? 'activo' : 'inactivo',
    fechaCreacion: new Date().toISOString(),
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);

  // La sesion vive en una cookie httpOnly del servidor; localStorage solo
  // guarda el perfil para pintar la UI sin esperar. Al arrancar se revalida
  // contra /api/me: si la cookie caduco o el usuario se desactivo, se limpia.
  useEffect(() => {
    const guardado = localStorage.getItem('currentUser');
    if (guardado) {
      try {
        setCurrentUser(JSON.parse(guardado));
      } catch {
        localStorage.removeItem('currentUser');
      }
    }

    db.getSesionActual()
      .then((dbUser) => {
        const usuario = aUsuarioApp(dbUser);
        setCurrentUser(usuario);
        localStorage.setItem('currentUser', JSON.stringify(usuario));
      })
      .catch(() => {
        setCurrentUser(null);
        localStorage.removeItem('currentUser');
      })
      .finally(() => setCargando(false));
  }, []);

  const login = useCallback(async (username: string, password: string): Promise<boolean> => {
    setAuthError(null);
    try {
      const dbUser = await db.login(username, password);
      const usuario = aUsuarioApp(dbUser);
      setCurrentUser(usuario);
      localStorage.setItem('currentUser', JSON.stringify(usuario));
      return true;
    } catch (error: any) {
      console.error('Error en login:', error);
      setAuthError(
        error instanceof db.ApiError && error.status === 401
          ? 'Usuario o contraseña incorrectos.'
          : error?.message || 'Error al conectar con el servidor. Intente nuevamente.'
      );
      return false;
    }
  }, []);

  const logout = useCallback(() => {
    // Invalida la cookie en el servidor; si falla, igual se limpia el cliente.
    db.logout().catch(() => undefined);
    setCurrentUser(null);
    localStorage.removeItem('currentUser');
  }, []);

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        login,
        logout,
        isAuthenticated: !!currentUser,
        authError,
        cargando,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
