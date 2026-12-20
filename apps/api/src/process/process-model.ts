import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { BpmnModdle, type Definitions } from 'bpmn-moddle';

/** Das dokumentierte Modell ist zugleich das ausgeführte – es gibt keine zweite Kopie. */
export const DEFAULT_PROCESS_MODEL_PATH = fileURLToPath(
  new URL('../../../../docs/03-prozessmodell.bpmn', import.meta.url),
);

type ModdleContext = Definitions;

export interface ProcessModel {
  readonly moddleContext: ModdleContext;
  /** Benutzer- und manuelle Aufgaben, die ein Mensch abschließt */
  readonly taskIds: ReadonlySet<string>;
  /** Ereignis-ID → ID der Nachricht, auf die das Ereignis wartet */
  readonly messageByElement: ReadonlyMap<string, string>;
}

interface ModdleElement {
  $type: string;
  id: string;
  processRef?: unknown;
  sourceRef?: { id: string };
  targetRef?: { id: string };
  participants?: ModdleElement[];
  messageFlows?: ModdleElement[];
  eventDefinitions?: { $type: string; messageRef?: { id: string } }[];
}

const HUMAN_TASK_TYPES = new Set(['bpmn:UserTask', 'bpmn:ManualTask']);

export async function loadProcessModel(path = DEFAULT_PROCESS_MODEL_PATH): Promise<ProcessModel> {
  const moddleContext = await new BpmnModdle().fromXML(await readFile(path, 'utf8'));
  const [warning] = moddleContext.warnings;
  if (warning) throw new Error(`BPMN-Modell fehlerhaft: ${warning.message}`);

  const elements = Object.values(moddleContext.elementsById) as ModdleElement[];
  removeBlackBoxMessageFlows(elements);

  const taskIds = new Set(elements.filter((e) => HUMAN_TASK_TYPES.has(e.$type)).map((e) => e.id));
  const messageByElement = new Map<string, string>();
  for (const element of elements) {
    const messageRef = element.eventDefinitions?.find(
      (d) => d.$type === 'bpmn:MessageEventDefinition',
    )?.messageRef;
    if (messageRef) messageByElement.set(element.id, messageRef.id);
  }
  return { moddleContext, taskIds, messageByElement };
}

/**
 * Nachrichtenflüsse zu Black-Box-Pools (Unterkunft, Bahn …) sind Dokumentation, nicht ausführbar, und bringen den
 * Serialisierer der Engine zum Absturz. Sie werden nur im Speicher entfernt; die BPMN-Datei bleibt vollständig.
 */
function removeBlackBoxMessageFlows(elements: ModdleElement[]): void {
  for (const collaboration of elements.filter((e) => e.$type === 'bpmn:Collaboration')) {
    const blackBoxes = new Set(
      (collaboration.participants ?? []).filter((p) => !p.processRef).map((p) => p.id),
    );
    collaboration.messageFlows = (collaboration.messageFlows ?? []).filter(
      (f) => !blackBoxes.has(f.sourceRef?.id ?? '') && !blackBoxes.has(f.targetRef?.id ?? ''),
    );
  }
}
