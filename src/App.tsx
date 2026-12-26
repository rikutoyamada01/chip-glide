export function App() {
  return (
    <main
      style={{
        display: 'grid',
        placeItems: 'center',
        height: '100%',
        padding: '24px',
        textAlign: 'center',
      }}
    >
      <div>
        <h1 style={{ letterSpacing: '0.08em', marginBottom: '8px', color: 'var(--gold-accent)' }}>
          CHIP GLIDE
        </h1>
        <p style={{ color: 'var(--text-muted)', margin: 0 }}>
          Environment ready — Three.js + C/WASM Poker Chip Engine
        </p>
      </div>
    </main>
  );
}
