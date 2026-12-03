    if (window.tailwind) {
      tailwind.config = {
        darkMode: 'class',
        theme: {
          extend: {
            fontFamily: { sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'] },
            colors: {
              studio: {
                bg: 'var(--bg-main)',
                surface: 'var(--bg-surface)',
                card: 'var(--bg-card)',
                hover: 'var(--bg-hover)',
                border: 'var(--border-subtle)',
                text: 'var(--text-primary)',
                muted: 'var(--text-secondary)',
              },
              accent: '#6366F1',
              split: '#F59E0B',
              ok: '#10B981',
            }
          }
        }
      };
    }
