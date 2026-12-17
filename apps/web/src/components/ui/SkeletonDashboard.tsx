export function SkeletonDashboard() {
  return (
    <div aria-busy="true" aria-label="Loading PeerLink workspace" style={{ display: 'grid', gap: 16 }}>
      <div className="neu-card" style={{ padding: 24 }}>
        <div className="skeleton-line" style={{ width: '48%', height: 24, marginBottom: 12 }} />
        <div className="skeleton-line" style={{ width: '82%', height: 14, marginBottom: 8 }} />
        <div className="skeleton-line" style={{ width: '64%', height: 14 }} />
      </div>
      <div className="pairing-grid">
        {[0, 1].map((idx) => (
          <div key={idx} className="neu-card" style={{ padding: 24, display: 'grid', gap: 14 }}>
            <div className="skeleton-line" style={{ width: '55%', height: 20 }} />
            <div className="skeleton-line" style={{ width: '90%', height: 14 }} />
            <div className="skeleton-line" style={{ width: '100%', height: 48, borderRadius: 12 }} />
          </div>
        ))}
      </div>
    </div>
  );
}
