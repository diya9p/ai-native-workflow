import { Editor } from "@/components/editor/Editor";

export default async function WorkflowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Editor workflowId={id} />;
}
