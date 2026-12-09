// The udev setup package marks only the physical CP2105 USB interface 00.
export const linuxEnhancedCat = { usbVendorId: 0xffff, usbProductId: 0x991a };

export function isDesktopLinux(browser?: { platform?: string; userAgent?: string; userAgentData?: { platform?: string } }): boolean {
  if (!browser) return false;
  const platform = browser.userAgentData?.platform || browser.platform || '';
  return /^Linux\b/i.test(platform) && !/\b(?:Android|CrOS)\b/i.test(browser.userAgent ?? '');
}

export function isDesktopWindows(browser?: { platform?: string; userAgentData?: { platform?: string } }): boolean {
  return /^Win/i.test(browser?.userAgentData?.platform || browser?.platform || '');
}
