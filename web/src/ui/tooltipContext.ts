import { createContext, useContext } from 'react';

/** Whether a TooltipProvider is above: the kit's icon-only Button shows its label as a tooltip only then. */
export const TooltipsProvided = createContext(false);

/** On a phone: where the tooltips a tap opened are drawn, a live region, so they are read out (TooltipProvider). */
export const TapRegion = createContext<HTMLElement | null>(null);

export const useTooltipsAvailable = (): boolean => useContext(TooltipsProvided);
