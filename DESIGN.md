# darkrib design system

The developer interface uses light, dark, and system themes with self-hosted Montserrat. Light mode uses a warm paper ground and dark mode uses an ink-gray ground. Violet marks primary actions and selections. Green, amber, and red indicate status.

## Layout

The component gallery pairs a section index with live examples and disclosure controls for their source. At narrow widths the index scrolls horizontally and examples stack. The shared header provides the theme selector.

## Type, surfaces, and motion

Use Montserrat for interface text and the system monospace stack for code and data. Use thin boundaries to group examples. Panel corners are 12 px and input and button corners are 8 px. The incoming page fades in over 155 ms. Keep the header and theme controls in place during navigation.

The animated disclosure reveals the answer from the question downward in 180 ms and closes in 120 ms. Update the caret and accessibility state at the start of the interaction. Render changes immediately under reduced motion.

## Behavior

The gallery uses native HTML controls. Buttons, form fields, disclosures, and theme controls have visible keyboard focus. Labels convey status and intent in addition to color. The worker planner groups each stepper with its value and gives the computed batch size a distinct surface.
