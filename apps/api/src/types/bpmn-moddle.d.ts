/** bpmn-moddle 10 liefert Typen nur für die Modellelemente, nicht für die Klasse selbst. */
declare module 'bpmn-moddle' {
  export interface ModdleWarning {
    message: string;
  }

  export interface Definitions {
    rootElement: unknown;
    elementsById: Record<string, unknown>;
    references: unknown[];
    warnings: ModdleWarning[];
  }

  export class BpmnModdle {
    fromXML(xml: string): Promise<Definitions>;
  }
}
