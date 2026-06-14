import type { Meta, StoryObj } from "@storybook/react";

function Placeholder() {
  return <p style={{ fontFamily: "sans-serif" }}>ExampleHR — Time Off (Module 0 scaffold)</p>;
}

const meta: Meta<typeof Placeholder> = {
  title: "Scaffold/Placeholder",
  component: Placeholder,
};
export default meta;

type Story = StoryObj<typeof Placeholder>;

export const Default: Story = {};
