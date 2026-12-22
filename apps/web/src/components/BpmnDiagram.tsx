import 'bpmn-js/dist/assets/bpmn-js.css';
import 'bpmn-js/dist/assets/diagram-js.css';
import NavigatedViewer from 'bpmn-js/lib/NavigatedViewer';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface Canvas {
  zoom: (level: number | 'fit-viewport', center?: 'auto') => number;
  addMarker: (elementId: string, marker: string) => void;
  removeMarker: (elementId: string, marker: string) => void;
}
interface Overlays {
  add: (elementId: string, overlay: { position: { top: number; left: number }; html: string }) => string;
  clear: () => void;
}

const ZOOM_STEP = 1.3;

/** Das ausgeführte BPMN-Modell, nur lesen; aktive Schritte sind umrandet und mit Text markiert. */
export default function BpmnDiagram({ xml, activeSteps }: { xml: string; activeSteps: readonly string[] }) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const [viewer, setViewer] = useState<NavigatedViewer | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const instance = new NavigatedViewer({ container: container.current! });
    let disposed = false;
    instance.importXML(xml).then(
      () => {
        if (disposed) return;
        instance.get<Canvas>('canvas').zoom('fit-viewport', 'auto');
        setViewer(instance);
      },
      () => !disposed && setFailed(true),
    );
    return () => {
      disposed = true;
      setViewer(null);
      instance.destroy();
    };
  }, [xml]);

  const label = t('process.here');
  const stepsKey = activeSteps.join(' ');
  useEffect(() => {
    if (!viewer) return;
    const canvas = viewer.get<Canvas>('canvas');
    const overlays = viewer.get<Overlays>('overlays');
    const steps = stepsKey.split(' ').filter(Boolean);
    const badge = document.createElement('span');
    badge.className = 'bpmn-here';
    badge.textContent = label;
    for (const id of steps) {
      canvas.addMarker(id, 'bpmn-active');
      overlays.add(id, { position: { top: -14, left: 6 }, html: badge.outerHTML });
    }
    return () => {
      for (const id of steps) canvas.removeMarker(id, 'bpmn-active');
      overlays.clear();
    };
  }, [viewer, stepsKey, label]);

  const zoom = (factor: number) => {
    const canvas = viewer?.get<Canvas>('canvas');
    canvas?.zoom(canvas.zoom(undefined as never) * factor, 'auto');
  };

  return (
    <div className="bpmn">
      <div className="button-row">
        <button type="button" className="secondary" onClick={() => zoom(ZOOM_STEP)}>
          {t('process.zoomIn')}
        </button>
        <button type="button" className="secondary" onClick={() => zoom(1 / ZOOM_STEP)}>
          {t('process.zoomOut')}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => viewer?.get<Canvas>('canvas').zoom('fit-viewport', 'auto')}
        >
          {t('process.zoomFit')}
        </button>
      </div>
      {failed && <p role="alert">{t('app.error')}</p>}
      {/* „group“ statt „img“: Darin sind bedienbare Elemente (Zeichenfläche, Logo-Link). */}
      <div ref={container} className="bpmn-canvas" role="group" aria-label={t('process.diagram')} />
    </div>
  );
}
