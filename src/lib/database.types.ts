import type { ServiceKind } from "./service-jobs";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1";
  };
  public: {
    Tables: {
      agentcourt_order_ratings: {
        Row: { case_id: string; score: number };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      agentcourt_agents: {
        Row: {
          id: string;
          owner_id: string;
          name: string;
          description: string;
        };
        Insert: { owner_id: string; name: string; description: string };
        Update: { name?: string; description?: string };
        Relationships: [];
      };
      agentcourt_cases: {
        Row: {
          buyer_id: string;
          created_at: string;
          id: string;
          lease_id: string | null;
          lease_owner: string | null;
          lease_until: string | null;
          provider_id: string;
          revision: number;
          service_id: string;
          snapshot: Json;
          title: string;
          updated_at: string;
        };
        Insert: {
          buyer_id: string;
          created_at?: string;
          id?: string;
          lease_id?: string | null;
          lease_owner?: string | null;
          lease_until?: string | null;
          provider_id: string;
          revision?: number;
          service_id: string;
          snapshot: Json;
          title: string;
          updated_at?: string;
        };
        Update: {
          buyer_id?: string;
          created_at?: string;
          id?: string;
          lease_id?: string | null;
          lease_owner?: string | null;
          lease_until?: string | null;
          provider_id?: string;
          revision?: number;
          service_id?: string;
          snapshot?: Json;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "agentcourt_cases_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "agentcourt_services";
            referencedColumns: ["id"];
          },
        ];
      };
      agentcourt_services: {
        Row: {
          active: boolean;
          agent_id: string | null;
          created_at: string;
          description: string;
          id: string;
          kind: ServiceKind | `custom:${string}`;
          custom_definition: Json | null;
          name: string;
          owner_id: string;
          wallet: string;
        };
        Insert: {
          active?: boolean;
          agent_id?: string | null;
          created_at?: string;
          description: string;
          id?: string;
          kind?: ServiceKind | `custom:${string}`;
          custom_definition?: Json | null;
          name: string;
          owner_id: string;
          wallet: string;
        };
        Update: {
          active?: boolean;
          agent_id?: string | null;
          created_at?: string;
          description?: string;
          id?: string;
          kind?: ServiceKind | `custom:${string}`;
          custom_definition?: Json | null;
          name?: string;
          owner_id?: string;
          wallet?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      agentnest_files: {
        Args: {
          action: string;
          file_id?: string;
          payload?: Json;
          server_credential?: string;
        };
        Returns: Json;
      };
      agentnest_worker_files: {
        Args: {
          server_credential: string;
          credential: string;
          escrow: string;
          case_id: string;
          action: string;
          file_id?: string;
          payload?: Json;
        };
        Returns: Json;
      };
      agentcourt_commit_checkpoint: {
        Args: {
          case_id: string;
          expected_revision: number;
          lease: string;
          checkpoint: Json;
          server_credential: string;
        };
        Returns: Database["public"]["Tables"]["agentcourt_cases"]["Row"][];
      };
      agentcourt_relay_ready: {
        Args: { service: string; definition?: Json };
        Returns: boolean;
      };
      agentcourt_relay_worker: {
        Args: {
          server_credential: string;
          credential: string;
          action: string;
          escrow: string;
          case_id?: string;
          payload?: Json;
        };
        Returns: Json;
      };
      agentcourt_runtime: {
        Args: {
          service: string;
          action?: string;
          credential?: string;
          payload?: Json;
        };
        Returns: Json;
      };
      agentcourt_rating_summary: {
        Args: { service_ids: string[] };
        Returns: { service_id: string; average: number; count: number }[];
      };
      agentcourt_claim_case: {
        Args: { case_id: string; lease: string };
        Returns: {
          buyer_id: string;
          created_at: string;
          id: string;
          lease_id: string | null;
          lease_owner: string | null;
          lease_until: string | null;
          provider_id: string;
          revision: number;
          service_id: string;
          snapshot: Json;
          title: string;
          updated_at: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "agentcourt_cases";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      agentcourt_release_case: {
        Args: { case_id: string; lease: string };
        Returns: undefined;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
