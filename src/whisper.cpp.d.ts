declare module 'whisper.cpp' {
  interface WhisperModule {
    FS_createDataFile(
      parent: string,
      name: string,
      data: Uint8Array,
      canRead: boolean,
      canWrite: boolean
    ): void;
    init(modelPath: string): boolean;
    full_default(samples: Float32Array, language: string, translate: boolean): number;
    free(): void;
  }

  interface WhisperFactoryOptions {
    print: (line: string) => void;
    printErr: (line: string) => void;
  }

  function createWhisper(options: WhisperFactoryOptions): Promise<WhisperModule>;

  export = createWhisper;
}
