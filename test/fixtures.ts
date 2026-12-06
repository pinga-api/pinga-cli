import type { TemplateExport } from "@pinga/sdk";

export function rawEnvelope(overrides: { slug?: string; version?: number; subject?: string } = {}): TemplateExport {
  return {
    version: "pinga.template.v1",
    exported_at: new Date().toISOString(),
    source: { organization_id_hash: null, exported_by_api_key_id_hash: null },
    template: { slug: overrides.slug ?? "pedido-confirmado", name: "Pedido confirmado", description: "Confirmação", from_address: "no-reply@loja.com.br" },
    version_data: {
      version: overrides.version ?? 1,
      subject: overrides.subject ?? "Seu pedido {{pedido.numero}} foi confirmado",
      mjml: "<mjml><mj-body><mj-text>Olá {{cliente.nome}}</mj-text></mj-body></mjml>",
      text_body: "Olá {{cliente.nome}}",
      document: null,
      variables: [
        { name: "cliente", type: "object", required: true },
        { name: "pedido", type: "object", required: true },
      ],
      blocks: null,
    },
  };
}

export function visualEnvelope(overrides: { slug?: string; version?: number } = {}): TemplateExport {
  const base = rawEnvelope({ slug: overrides.slug ?? "pedido-visual", version: overrides.version });
  return {
    ...base,
    version_data: {
      ...base.version_data,
      mjml: "<mjml>derivado</mjml>",
      document: {
        schema_version: 1,
        subject: "Seu pedido {{pedido.numero}} foi confirmado",
        blocks: [{ id: "b1", type: "text", props: { text: "Olá {{cliente.nome}}" } }],
      },
    },
  };
}
