export const mutationLoadingStart = () => {
  window.dispatchEvent(new CustomEvent('lgm:mutation-loading-start'));
};

export const mutationLoadingEnd = () => {
  window.dispatchEvent(new CustomEvent('lgm:mutation-loading-end'));
};
