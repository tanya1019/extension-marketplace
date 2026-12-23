// A panel is a Vue component. This one needs no build step and no imports.
const backgroundPanel = {
  props: ['sessionMode'],
  render: () => '',
  mounted() {
    this.box = document.createElement('div');
    this.box.textContent = 'Background Demo 1.0.0';
    this.box.style.cssText = 'height: 100%; padding: 2rem; background: lightblue';
    this.$el.after(this.box);
  },
  unmounted() {
    this.box.remove();
  },
};

export default {panels: {background: backgroundPanel}};
