import type { VehicleType } from '../shared/core.ts';

export function vehicleMarker(type: VehicleType, own: boolean, heading: number | null): string {
  const body = type === 'truck' || type === 'bus'
    ? '<rect class="body" x="10" y="3" width="28" height="58" rx="5"/><rect class="glass" x="14" y="43" width="20" height="10" rx="2"/><rect class="detail" x="14" y="9" width="20" height="27" rx="2"/>'
    : type === 'motorcycle'
      ? '<rect class="body" x="19" y="13" width="10" height="39" rx="5"/><circle class="wheel" cx="24" cy="7" r="5"/><circle class="wheel" cx="24" cy="57" r="5"/><rect class="detail" x="13" y="27" width="22" height="8" rx="3"/>'
      : '<path class="body" d="M16 4h16c3 0 5 2 6 6l3 11v27c0 6-4 11-10 11H17C11 59 7 54 7 48V21l3-11c1-4 3-6 6-6Z"/><path class="glass" d="M15 13h18l3 12H12l3-12ZM12 43h24v8H12v-8Z"/><path class="detail" d="M15 30h18v8H15z"/>';
  const angle = heading === null ? 0 : heading;
  return `<div class="vehicle-map-marker ${own ? 'own' : 'peer'}" style="transform:rotate(${angle}deg)"><svg viewBox="0 0 48 64" width="40" height="54" aria-hidden="true"><rect class="wheel" x="2" y="20" width="7" height="13" rx="2"/><rect class="wheel" x="39" y="20" width="7" height="13" rx="2"/><rect class="wheel" x="2" y="39" width="7" height="13" rx="2"/><rect class="wheel" x="39" y="39" width="7" height="13" rx="2"/>${body}<rect class="light" x="11" y="5" width="6" height="3" rx="1"/><rect class="light" x="31" y="5" width="6" height="3" rx="1"/></svg></div>`;
}
