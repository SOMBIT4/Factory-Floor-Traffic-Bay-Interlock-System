'use client';

import { PlusIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { CreateJunctionForm } from '@/components/console/create-junction-form';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useCreateJunction } from '@/lib/api/hooks';

export function CreateJunctionDialog({ label = 'New junction' }: { label?: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const createJunction = useCreateJunction();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <PlusIcon aria-hidden="true" />
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Create a junction</DialogTitle>
        <DialogDescription>
          It starts in all-red, automatic mode, and is controlled independently of other junctions.
        </DialogDescription>
        {/* Remounted on every open, so the form always starts clean. */}
        {open && (
          <CreateJunctionForm
            onSubmit={async (request) => {
              const created = await createJunction.mutateAsync(request);
              setOpen(false);
              router.push(`/junctions/${encodeURIComponent(created.junction_id)}`);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
