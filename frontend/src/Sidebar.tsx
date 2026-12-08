import { useState } from 'react';
import {
  Briefcase,
  EyeOff,
  FileText,
  Handshake,
  LogOut,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
  SlidersHorizontal,
  Sun,
  UserRound,
} from 'lucide-react';
import { useAuth } from './auth/useAuth';
import { BrandMark } from './ui';

export type View = 'chat' | 'dashboard' | 'hidden' | 'applications' | 'hires' | 'profile';

type SidebarProps = {
  active: View;
  onNavigate: (view: View) => void;
  onSignOut: () => void;
  onOpenSearchSettings: () => void;
};

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'BH';
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
}

export function Sidebar({ active, onNavigate, onSignOut, onOpenSearchSettings }: SidebarProps) {
  const { user } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const isCompany = user?.role === 'COMPANY';

  const items = isCompany
    ? [
        { view: 'dashboard' as const, label: 'Applications', icon: <Briefcase size={16} /> },
        { view: 'hidden' as const, label: 'Posted jobs', icon: <Send size={16} /> },
        { view: 'hires' as const, label: 'Hires', icon: <Handshake size={16} /> },
      ]
    : [
        { view: 'chat' as const, label: 'Chat', icon: <MessageCircle size={16} /> },
        { view: 'dashboard' as const, label: 'Browse jobs', icon: <Sun size={16} /> },
        { view: 'hidden' as const, label: 'Hidden jobs', icon: <EyeOff size={16} /> },
        { view: 'applications' as const, label: 'Applications', icon: <FileText size={16} /> },
        { view: 'hires' as const, label: 'Hires', icon: <Handshake size={16} /> },
        { view: 'profile' as const, label: 'Profile', icon: <UserRound size={16} /> },
      ];

  return (
    <div className={`sidebar-col${collapsed ? ' collapsed' : ''}`}>
      <div className="side-brand">
        <a
          className="brand-link"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            onNavigate(isCompany ? 'dashboard' : 'chat');
          }}
        >
          <span className="brand-mark rose"><BrandMark size={24} /></span>
          <span className="brand-name">BestHire</span>
        </a>
        <button
          type="button"
          className="collapse-btn"
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => setCollapsed((current) => !current)}
        >
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
      </div>

      <aside className="side-panel">
        <nav className="side-nav" aria-label="Main">
          {items.map((item) => (
            <button
              key={item.view}
              type="button"
              className={`side-nav-item${active === item.view ? ' active' : ''}`}
              aria-current={active === item.view ? 'page' : undefined}
              aria-label={item.label}
              title={item.label}
              onClick={() => onNavigate(item.view)}
            >
              {item.icon}
              <span className="side-nav-label">{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="side-bottom">
          <div className="side-user" title={user?.email}>
            <span className="avatar">{initialsOf(user?.name ?? '')}</span>
            <span className="side-user-text">
              <strong>{user?.name}</strong>
              <span>{user?.email}</span>
            </span>
          </div>
          <div className="side-divider" />
          {!isCompany && (
            <button
              type="button"
              className="side-signout"
              aria-label="Search settings"
              title="Search settings"
              onClick={onOpenSearchSettings}
            >
              <SlidersHorizontal size={16} />
              <span className="side-nav-label">Search settings</span>
            </button>
          )}
          <button
            type="button"
            className="side-signout"
            aria-label="Sign out"
            title="Sign out"
            onClick={onSignOut}
          >
            <LogOut size={16} />
            <span className="side-nav-label">Sign out</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
